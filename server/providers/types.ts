/**
 * Open Banking provider adapter contract.
 *
 * Each provider (currently TrueLayer) implements this interface and
 * converts its own API shapes into these normalised ones. The sync engine
 * never sees provider-specific JSON. All adapters are READ-ONLY: there is no
 * method that can move money, by design.
 *
 * Runtime-agnostic: only uses `fetch` and Web Crypto, so the same code runs in
 * Node (tests, local scripts) and Deno (Supabase Edge Functions).
 */
import type { BankId, CurrencyCode, TransactionStatus } from '../../src/domain/types'

export type ProviderName = 'truelayer'

export interface ProviderTokens {
  accessToken: string
  refreshToken: string | null
  /** When the access token expires (ISO). */
  expiresAt: string | null
}

export interface ConnectionMeta {
  /** Provider's id for this bank consent (TrueLayer credentials_id). */
  providerConnectionId: string | null
  /** When the user's consent ends and must be renewed (ISO). */
  consentExpiresAt: string | null
}

export interface NormalisedAccount {
  /** Stable id used to recognise the same account across re-authorisations. */
  providerAccountId: string
  /** Id to use in API calls for this session (may change when consent is renewed). */
  apiId: string
  name: string
  type: 'current' | 'savings' | 'credit_card'
  currency: CurrencyCode
  /** Last 4 digits only — full numbers are never stored. */
  mask: string | null
}

export interface NormalisedBalance {
  /** Minor units of the account currency. */
  currentMinor: number
  availableMinor: number | null
  currency: CurrencyCode
  asOf: string
}

export interface NormalisedTransaction {
  providerTxId: string
  status: TransactionStatus
  bookedAt: string
  /** Signed minor units: negative = money out. */
  amountMinor: number
  currency: CurrencyCode
  merchantName: string
  description: string
}

/**
 * Present only when YOU triggered the sync (the app is open). Banks allow
 * unlimited user-present requests but only ~4 unattended ones per day.
 */
export interface PsuContext {
  ipAddress: string
  userAgent: string
}

export interface AuthLinkInput {
  bank: BankId
  /** Opaque, single-use value we verify on the callback (CSRF protection). */
  state: string
  redirectUri: string
  /** How long consent should last (providers cap this, usually at 90 days). */
  consentDays: number
}

export interface CodeExchangeResult {
  tokens: ProviderTokens
  meta: ConnectionMeta
}

export interface BankProvider {
  readonly name: ProviderName
  readonly environment: 'sandbox' | 'live'
  /** Banks this provider can connect for us. */
  supports(bank: BankId): boolean
  createAuthLink(input: AuthLinkInput): Promise<string>
  exchangeCode(code: string, redirectUri: string): Promise<CodeExchangeResult>
  /** Return fresh tokens if needed (no-op for providers without refresh). */
  refresh(tokens: ProviderTokens): Promise<ProviderTokens>
  listAccounts(tokens: ProviderTokens, meta: ConnectionMeta): Promise<NormalisedAccount[]>
  getBalance(tokens: ProviderTokens, apiId: string, psu?: PsuContext): Promise<NormalisedBalance>
  /** Booked AND pending transactions since `from` (inclusive). */
  getTransactions(tokens: ProviderTokens, apiId: string, from: Date, to: Date, psu?: PsuContext): Promise<NormalisedTransaction[]>
  /** Revoke consent at the provider. Must not throw if already revoked. */
  revoke(tokens: ProviderTokens, meta: ConnectionMeta): Promise<void>
}

/** What went wrong, in terms the app can act on. */
export type ProviderErrorKind =
  | 'consent_expired' // user must reconnect
  | 'consent_revoked' // user withdrew consent at the bank
  | 'rate_limited' // try later
  | 'temporary' // bank/provider outage, network — retry safely
  | 'invalid_request' // our bug or bad config
  | 'not_configured' // credentials missing

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind
  readonly status: number | null
  constructor(kind: ProviderErrorKind, message: string, status: number | null = null) {
    super(message)
    this.name = 'ProviderError'
    this.kind = kind
    this.status = status
  }
  get retryable() {
    return this.kind === 'temporary' || this.kind === 'rate_limited'
  }
  /** Safe, short message for logs / UI — never includes tokens or payloads. */
  get userMessage() {
    switch (this.kind) {
      case 'consent_expired':
        return 'Your bank consent has expired — reconnect to keep syncing.'
      case 'consent_revoked':
        return 'Access was withdrawn at the bank — reconnect if you want to keep syncing.'
      case 'rate_limited':
        return 'The bank is limiting requests right now — will retry later.'
      case 'temporary':
        return 'The bank or provider is temporarily unavailable — will retry later.'
      case 'not_configured':
        return 'This bank provider has not been configured on the server yet.'
      default:
        return 'The bank provider rejected the request.'
    }
  }
}
