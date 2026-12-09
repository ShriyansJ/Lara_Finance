/**
 * TrueLayer Data API v1 adapter (read-only).
 *
 * Built from TrueLayer's API reference (checked 8 Dec 2026):
 *   auth:   {auth host}/?response_type=code&client_id&redirect_uri&scope&providers&state
 *   token:  POST {auth host}/connect/token  (JSON body)
 *   data:   {api host}/data/v1/me | /accounts | /accounts/{id}/balance
 *           | /accounts/{id}/transactions | /accounts/{id}/transactions/pending
 *   revoke: DELETE {auth host}/api/delete  (Bearer access token)
 *   banks:  GET {auth host}/api/providers?clientId&scopes&country  (public, no token)
 *
 * Notes from the docs that shape this code:
 *   - `transaction_id` "may change between requests" → we key on
 *     normalised_provider_transaction_id, then provider_transaction_id.
 *   - Expired consent is HTTP 400 `invalid_grant`, revoked is 403 `access_denied`.
 *   - Adding `provider_id` to the auth link skips TrueLayer's bank picker, so
 *     "Connect Monzo" goes straight to Monzo. The id is looked up from the
 *     providers list (never guessed); if the lookup fails the user simply
 *     picks the bank on TrueLayer's screen.
 *   - Unattended calls are limited (~4/day); sending X-PSU-IP marks a call as user-present.
 *   - TrueLayer recommends Data API v3 for new integrations; v1 is used here
 *     because it's fully documented and testable in sandbox. The adapter
 *     interface means swapping to v3 only touches this file.
 */
import { isConnectableBank, type BankId, type ConnectableBank } from '../../src/domain/types'
import { decimalToMinor, httpJson, maskOf, type HttpOptions } from '../http'
import {
  ProviderError,
  type AuthLinkInput,
  type BankProvider,
  type CodeExchangeResult,
  type ConnectionMeta,
  type NormalisedAccount,
  type NormalisedBalance,
  type NormalisedTransaction,
  type ProviderTokens,
  type PsuContext,
} from './types'

export interface TrueLayerConfig {
  clientId: string
  clientSecret: string
  environment: 'sandbox' | 'live'
  /** Override hosts (tests / if TrueLayer changes them). */
  authHost?: string
  apiHost?: string
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}

interface TlEnvelope<T> {
  results: T[]
  status?: string
}

interface TlAccount {
  account_id: string
  account_type?: string
  display_name?: string
  currency: string
  account_number?: { iban?: string; number?: string; sort_code?: string }
  provider?: { provider_id?: string }
  update_timestamp?: string
}

interface TlBalance {
  currency: string
  current: number
  available?: number
  overdraft?: number
  update_timestamp?: string
}

interface TlTransaction {
  transaction_id: string
  normalised_provider_transaction_id?: string
  provider_transaction_id?: string
  timestamp: string
  description: string
  amount: number
  currency: string
  transaction_type?: 'DEBIT' | 'CREDIT'
  transaction_category?: string
  merchant_name?: string
  meta?: Record<string, unknown>
}

interface TlMe {
  credentials_id?: string
  consent_expires_at?: string
  consent_status?: string
  provider?: { provider_id?: string }
}

const SCOPES = 'info accounts balance transactions offline_access'
const DATA_SCOPES = 'info accounts balance transactions'

/** One bank as listed by TrueLayer's providers endpoint. */
export interface TlProviderInfo {
  provider_id: string
  display_name: string
  country?: string
  scopes?: string[]
}

const BANK_NAME: Record<ConnectableBank, RegExp> = {
  monzo: /\bmonzo\b/i,
  revolut: /\brevolut\b/i,
  santander: /\bsantander\b/i,
  starling: /\bstarling\b/i,
  natwest: /\bnat ?west\b/i,
  lloyds: /\blloyds\b/i,
  hsbc: /\bhsbc\b/i,
  nationwide: /\bnationwide\b/i,
  // "Barclays" only: Barclaycard (credit cards) is a separate provider and doesn't match.
  barclays: /\bbarclays\b/i,
}
// Business banking variants (e.g. "NatWest Bankline", "HSBC Kinetic") are skipped.
const BUSINESS = /business|corporate|commercial|international|bankline|kinetic|clearspend/i

/**
 * Pick the personal-banking provider for one of our banks from TrueLayer's
 * list: name must match, business/corporate variants are skipped, and Open
 * Banking (`ob-…`) entries win over older OAuth ones.
 */
export function pickProvider(bank: BankId, list: TlProviderInfo[]): TlProviderInfo | null {
  if (!isConnectableBank(bank)) return null
  const matches = list.filter((p) => BANK_NAME[bank].test(p.display_name) && !BUSINESS.test(p.display_name) && !BUSINESS.test(p.provider_id))
  matches.sort((a, b) => Number(b.provider_id.startsWith('ob-')) - Number(a.provider_id.startsWith('ob-')) || a.display_name.length - b.display_name.length)
  return matches[0] ?? null
}

/** TrueLayer timestamps may omit the time zone; dates at midnight are treated as UK calendar days (noon UTC avoids day shifts). */
export function normaliseTimestamp(ts: string): string {
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(ts)
  const d = new Date(hasZone ? ts : `${ts}Z`)
  if (Number.isNaN(d.getTime())) throw new ProviderError('invalid_request', 'Unexpected timestamp format')
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) d.setUTCHours(12)
  return d.toISOString()
}

/**
 * TrueLayer's public list of UK banks enabled for a client. Needs only the
 * client id (no secret, no user token), so `npm run bank:list` works before
 * the secret is configured.
 */
export async function listTrueLayerBanks(
  clientId: string,
  environment: 'sandbox' | 'live',
  opts: { authHost?: string; fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {},
): Promise<TlProviderInfo[]> {
  const host = opts.authHost ?? (environment === 'sandbox' ? 'https://auth.truelayer-sandbox.com' : 'https://auth.truelayer.com')
  const q = new URLSearchParams({ clientId, scopes: DATA_SCOPES, country: 'uk' })
  const { data } = await httpJson<TlProviderInfo[] | { results?: TlProviderInfo[] }>(`${host}/api/providers?${q.toString().replace(/\+/g, '%20')}`, {
    headers: { Accept: 'application/json' },
    fetchImpl: opts.fetchImpl,
    sleep: opts.sleep,
  })
  const list = Array.isArray(data) ? data : (data?.results ?? [])
  return list.filter((p) => p && typeof p.provider_id === 'string' && typeof p.display_name === 'string')
}

export class TrueLayerProvider implements BankProvider {
  readonly name = 'truelayer' as const
  readonly environment: 'sandbox' | 'live'
  private readonly authHost: string
  private readonly apiHost: string

  constructor(private readonly config: TrueLayerConfig) {
    if (!config.clientId || !config.clientSecret) throw new ProviderError('not_configured', 'TrueLayer client id/secret missing')
    this.environment = config.environment
    const sandbox = config.environment === 'sandbox'
    this.authHost = config.authHost ?? (sandbox ? 'https://auth.truelayer-sandbox.com' : 'https://auth.truelayer.com')
    this.apiHost = config.apiHost ?? (sandbox ? 'https://api.truelayer-sandbox.com' : 'https://api.truelayer.com')
  }

  supports(bank: BankId) {
    // Sandbox only offers TrueLayer's Mock Bank; it stands in for whichever bank you pick.
    return isConnectableBank(bank)
  }

  private http<T>(url: string, opts: HttpOptions = {}) {
    return httpJson<T>(url, { ...opts, fetchImpl: this.config.fetchImpl, sleep: this.config.sleep })
  }

  private dataHeaders(tokens: ProviderTokens, psu?: PsuContext): Record<string, string> {
    const h: Record<string, string> = { Authorization: `Bearer ${tokens.accessToken}`, Accept: 'application/json' }
    if (psu?.ipAddress) h['X-PSU-IP'] = psu.ipAddress
    return h
  }

  /** UK banks this TrueLayer client can connect (read-only, public endpoint). */
  listBanks(): Promise<TlProviderInfo[]> {
    return listTrueLayerBanks(this.config.clientId, this.environment, { authHost: this.authHost, fetchImpl: this.config.fetchImpl, sleep: this.config.sleep })
  }

  /** TrueLayer's provider for this bank, or null if it isn't offered. */
  async findProvider(bank: BankId): Promise<TlProviderInfo | null> {
    return pickProvider(bank, await this.listBanks())
  }

  async createAuthLink(input: AuthLinkInput): Promise<string> {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.config.clientId,
      redirect_uri: input.redirectUri,
      scope: SCOPES,
      state: input.state,
      providers: this.environment === 'sandbox' ? 'uk-cs-mock uk-ob-all uk-oauth-all' : 'uk-ob-all uk-oauth-all',
    })
    // Live: jump straight to the chosen bank. Sandbox only has the Mock Bank, so show the picker.
    if (this.environment === 'live') {
      const match = await this.findProvider(input.bank).catch(() => null)
      if (match) params.set('provider_id', match.provider_id)
    }
    // TrueLayer expects %20 between scopes, not "+".
    return `${this.authHost}/?${params.toString().replace(/\+/g, '%20')}`
  }

  private async token(body: Record<string, string>): Promise<ProviderTokens> {
    const { data } = await this.http<{ access_token: string; expires_in?: number; refresh_token?: string }>(`${this.authHost}/connect/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ client_id: this.config.clientId, client_secret: this.config.clientSecret, ...body }),
    })
    if (!data?.access_token) throw new ProviderError('invalid_request', 'Token response missing access_token')
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? null,
      expiresAt: new Date(Date.now() + (data.expires_in ?? 3600) * 1000).toISOString(),
    }
  }

  async exchangeCode(code: string, redirectUri: string): Promise<CodeExchangeResult> {
    const tokens = await this.token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri })
    const meta = await this.me(tokens)
    return { tokens, meta }
  }

  async refresh(tokens: ProviderTokens): Promise<ProviderTokens> {
    const fresh = tokens.expiresAt && new Date(tokens.expiresAt).getTime() - Date.now() > 120_000
    if (fresh) return tokens
    if (!tokens.refreshToken) throw new ProviderError('consent_expired', 'No refresh token available')
    const next = await this.token({ grant_type: 'refresh_token', refresh_token: tokens.refreshToken })
    // Refresh tokens may or may not rotate — keep the old one if a new one isn't issued.
    return { ...next, refreshToken: next.refreshToken ?? tokens.refreshToken }
  }

  private async me(tokens: ProviderTokens): Promise<ConnectionMeta> {
    const { data } = await this.http<TlEnvelope<TlMe>>(`${this.apiHost}/data/v1/me`, { headers: this.dataHeaders(tokens) })
    const me = data?.results?.[0]
    return {
      providerConnectionId: me?.credentials_id ?? null,
      consentExpiresAt: me?.consent_expires_at ? new Date(me.consent_expires_at).toISOString() : new Date(Date.now() + 90 * 864e5).toISOString(),
    }
  }

  async listAccounts(tokens: ProviderTokens): Promise<NormalisedAccount[]> {
    const { data } = await this.http<TlEnvelope<TlAccount>>(`${this.apiHost}/data/v1/accounts`, { headers: this.dataHeaders(tokens) })
    return (data?.results ?? []).map((a) => ({
      providerAccountId: a.account_id,
      apiId: a.account_id,
      name: (a.display_name || 'Account').slice(0, 80),
      type: /SAVINGS/i.test(a.account_type ?? '') ? 'savings' : 'current',
      currency: (a.currency || 'GBP').toUpperCase(),
      mask: maskOf(a.account_number?.number ?? a.account_number?.iban),
    }))
  }

  async getBalance(tokens: ProviderTokens, apiId: string, psu?: PsuContext): Promise<NormalisedBalance> {
    const { data } = await this.http<TlEnvelope<TlBalance>>(`${this.apiHost}/data/v1/accounts/${encodeURIComponent(apiId)}/balance`, {
      headers: this.dataHeaders(tokens, psu),
    })
    const b = data?.results?.[0]
    if (!b) throw new ProviderError('invalid_request', 'Balance missing in response')
    return {
      currentMinor: decimalToMinor(b.current),
      availableMinor: b.available === undefined || b.available === null ? null : decimalToMinor(b.available),
      currency: b.currency.toUpperCase(),
      asOf: b.update_timestamp ? normaliseTimestamp(b.update_timestamp) : new Date().toISOString(),
    }
  }

  async getTransactions(tokens: ProviderTokens, apiId: string, from: Date, to: Date, psu?: PsuContext): Promise<NormalisedTransaction[]> {
    const q = new URLSearchParams({ from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) })
    const base = `${this.apiHost}/data/v1/accounts/${encodeURIComponent(apiId)}/transactions`
    const headers = this.dataHeaders(tokens, psu)
    const [settled, pending] = await Promise.all([
      this.http<TlEnvelope<TlTransaction>>(`${base}?${q}`, { headers }),
      // Not every bank supports pending transactions — treat a 4xx here as "none".
      this.http<TlEnvelope<TlTransaction>>(`${base}/pending?${q}`, { headers }).catch((e) => {
        if (e instanceof ProviderError && e.kind === 'invalid_request') return { status: 200, data: { results: [] } }
        throw e
      }),
    ])
    const map = (t: TlTransaction, status: 'booked' | 'pending'): NormalisedTransaction => {
      const id = t.normalised_provider_transaction_id || t.provider_transaction_id || t.transaction_id
      let amountMinor = decimalToMinor(t.amount)
      // Defensive: the docs' examples show debits as negative; enforce it from transaction_type.
      if (t.transaction_type === 'DEBIT' && amountMinor > 0) amountMinor = -amountMinor
      if (t.transaction_type === 'CREDIT' && amountMinor < 0) amountMinor = -amountMinor
      const meta = (t.meta ?? {}) as { provider_merchant_name?: string }
      return {
        providerTxId: `tl:${status === 'pending' ? 'p:' : ''}${id}`.slice(0, 200),
        status,
        bookedAt: normaliseTimestamp(t.timestamp),
        amountMinor,
        currency: (t.currency || 'GBP').toUpperCase(),
        merchantName: (t.merchant_name || meta.provider_merchant_name || t.description || 'Unknown').slice(0, 120),
        description: (t.description || '').slice(0, 500),
      }
    }
    return [...(settled.data?.results ?? []).map((t) => map(t, 'booked')), ...(pending.data?.results ?? []).map((t) => map(t, 'pending'))]
  }

  async revoke(tokens: ProviderTokens): Promise<void> {
    try {
      await this.http(`${this.authHost}/api/delete`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokens.accessToken}` }, retries: 1 })
    } catch (e) {
      // Already expired/revoked is fine — the goal is "no access".
      if (e instanceof ProviderError && (e.kind === 'consent_expired' || e.kind === 'consent_revoked')) return
      throw e
    }
  }
}
