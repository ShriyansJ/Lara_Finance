/**
 * Tests for the bank integration. Provider HTTP traffic is faked with
 * responses shaped exactly like the providers' documented API examples —
 * these fakes exist ONLY in tests; production code never fabricates data.
 */
import { describe, expect, it } from 'vitest'
import { decryptToken, encryptToken, generateKeyBase64, importTokenKey } from './crypto'
import { classify, decimalToMinor, httpJson, maskOf } from './http'
import { TrueLayerProvider, normaliseTimestamp, pickProvider } from './providers/truelayer'
import { ProviderError, type BankProvider, type NormalisedTransaction, type ProviderTokens } from './providers/types'
import { MemoryRepository } from './memoryRepository'
import { completeConnection, connectBank, disconnectBank, syncConnection, syncDueConnections, type SyncDeps } from './sync'

const noSleep = async () => {}

type Handler = (url: URL, init: RequestInit) => { status?: number; body?: unknown; headers?: Record<string, string> }
function fakeFetch(handler: Handler) {
  const calls: { url: URL; init: RequestInit }[] = []
  const impl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input))
    calls.push({ url, init })
    const r = handler(url, init)
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers })
  }) as typeof fetch
  return { impl, calls }
}

// ---------------------------------------------------------------------------
describe('token encryption', () => {
  it('round-trips and is bound to the connection id', async () => {
    const key = await importTokenKey(generateKeyBase64())
    const sealed = await encryptToken(key, 'secret-access-token', 'conn-1')
    expect(sealed).not.toContain('secret')
    expect(await decryptToken(key, sealed, 'conn-1')).toBe('secret-access-token')
    await expect(decryptToken(key, sealed, 'conn-2')).rejects.toThrow()
  })
  it('rejects a wrong-sized key', async () => {
    await expect(importTokenKey(btoa('short'))).rejects.toThrow(/32 bytes/)
  })
})

describe('http helpers', () => {
  it('retries rate limits and server errors, then succeeds', async () => {
    let n = 0
    const { impl } = fakeFetch(() => (++n < 3 ? { status: n === 1 ? 429 : 503 } : { body: { ok: true } }))
    const r = await httpJson<{ ok: boolean }>('https://x.test/a', { fetchImpl: impl, sleep: noSleep })
    expect(r.data.ok).toBe(true)
    expect(n).toBe(3)
  })
  it('classifies documented error codes', () => {
    expect(classify(400, { error: 'invalid_grant' }).kind).toBe('consent_expired')
    expect(classify(403, { error: 'access_denied' }).kind).toBe('consent_revoked')
    expect(classify(401, { error: 'EXPIRED_SESSION', code: 401 }).kind).toBe('consent_expired')
    expect(classify(429, { error: 'provider_request_limit_exceeded' }).kind).toBe('rate_limited')
    expect(classify(400, { error: 'ASPSP_ERROR' }).kind).toBe('temporary')
    expect(classify(400, { error: 'validation_error' }).kind).toBe('invalid_request')
  })
  it('converts amounts without floating point and masks account numbers', () => {
    expect(decimalToMinor(-2.99)).toBe(-299)
    expect(decimalToMinor('1234.5')).toBe(123450)
    expect(decimalToMinor('0.10')).toBe(10)
    expect(maskOf('GB33BUKB20201555555555')).toBe('5555')
  })
})

// ---------------------------------------------------------------------------
describe('TrueLayer adapter', () => {
  const tlHandler: Handler = (url) => {
    if (url.pathname === '/connect/token') return { body: { access_token: 'at-1', expires_in: 3600, refresh_token: 'rt-1', token_type: 'Bearer', scope: 'info accounts' } }
    if (url.pathname === '/data/v1/me')
      return { body: { results: [{ credentials_id: 'cred-1', consent_expires_at: '2027-03-08T10:00:00.000Z', consent_status: 'Authorised' }], status: 'Succeeded' } }
    if (url.pathname === '/data/v1/accounts')
      return {
        body: {
          results: [
            {
              account_id: 'acc-a',
              account_type: 'TRANSACTION',
              display_name: 'Personal Account',
              currency: 'GBP',
              account_number: { number: '12345678', sort_code: '04-00-04' },
              provider: { provider_id: 'mock' },
              update_timestamp: '2026-12-08T09:00:00Z',
            },
          ],
          status: 'Succeeded',
        },
      }
    if (url.pathname.endsWith('/balance')) return { body: { results: [{ currency: 'GBP', current: 1284.37, available: 1200, update_timestamp: '2026-12-08T09:00:00Z' }] } }
    if (url.pathname.endsWith('/transactions/pending'))
      return { body: { results: [{ transaction_id: 'p-tmp', timestamp: '2026-12-08T08:00:00', description: 'PRET A MANGER', amount: -4.25, currency: 'GBP', transaction_type: 'DEBIT', transaction_category: 'PURCHASE', merchant_name: 'Pret A Manger' }] } }
    if (url.pathname.endsWith('/transactions'))
      return {
        body: {
          results: [
            { transaction_id: 'changes-1', normalised_provider_transaction_id: 'npt-1', timestamp: '2026-12-01T00:00:00', description: 'TESCO STORES 3211', amount: -25.25, currency: 'GBP', transaction_type: 'DEBIT', transaction_category: 'PURCHASE', merchant_name: 'Tesco' },
            { transaction_id: 'changes-2', normalised_provider_transaction_id: 'npt-2', timestamp: '2026-11-25T00:00:00', description: 'SALARY NORTHWIND', amount: 3150, currency: 'GBP', transaction_type: 'CREDIT', transaction_category: 'CREDIT' },
          ],
          status: 'Succeeded',
        },
      }
    if (url.pathname === '/api/delete') return { status: 200 }
    return { status: 404, body: { error: 'not_found' } }
  }

  it('builds a sandbox auth link with the documented parameters', async () => {
    const tl = new TrueLayerProvider({ clientId: 'sandbox-ledger', clientSecret: 's', environment: 'sandbox' })
    const url = new URL(await tl.createAuthLink({ bank: 'monzo', state: 'st-1', redirectUri: 'https://x.test/cb', consentDays: 90 }))
    expect(url.origin).toBe('https://auth.truelayer-sandbox.com')
    expect(url.searchParams.get('response_type')).toBe('code')
    expect(url.searchParams.get('scope')).toBe('info accounts balance transactions offline_access')
    expect(url.searchParams.get('providers')).toContain('uk-cs-mock')
    expect(url.searchParams.get('state')).toBe('st-1')
    expect(url.toString()).not.toMatch(/scope=[^&]*\+/)
  })

  it('exchanges the code, reads consent expiry and maps accounts/transactions', async () => {
    const { impl, calls } = fakeFetch(tlHandler)
    const tl = new TrueLayerProvider({ clientId: 'c', clientSecret: 's', environment: 'sandbox', fetchImpl: impl, sleep: noSleep })
    const { tokens, meta } = await tl.exchangeCode('code-1', 'https://x.test/cb')
    const tokenCall = calls.find((c) => c.url.pathname === '/connect/token')!
    expect(JSON.parse(String(tokenCall.init.body))).toMatchObject({ grant_type: 'authorization_code', code: 'code-1', client_secret: 's' })
    expect(meta).toEqual({ providerConnectionId: 'cred-1', consentExpiresAt: '2027-03-08T10:00:00.000Z' })

    const [acc] = await tl.listAccounts(tokens)
    expect(acc).toMatchObject({ providerAccountId: 'acc-a', name: 'Personal Account', type: 'current', mask: '5678', currency: 'GBP' })
    const bal = await tl.getBalance(tokens, acc.apiId)
    expect(bal.currentMinor).toBe(128437)

    const txs = await tl.getTransactions(tokens, acc.apiId, new Date('2026-11-01'), new Date('2026-12-08'), { ipAddress: '203.0.113.7', userAgent: 'x' })
    expect(txs.map((t) => [t.providerTxId, t.amountMinor, t.status])).toEqual([
      ['tl:npt-1', -2525, 'booked'],
      ['tl:npt-2', 315000, 'booked'],
      ['tl:p:p-tmp', -425, 'pending'],
    ])
    const txCall = calls.find((c) => c.url.pathname.endsWith('/transactions'))!
    expect((txCall.init.headers as Record<string, string>)['X-PSU-IP']).toBe('203.0.113.7')
    expect(txCall.url.searchParams.get('from')).toBe('2026-11-01')
  })

  it('treats midnight timestamps as calendar days', () => {
    expect(normaliseTimestamp('2026-12-01T00:00:00')).toBe('2026-12-01T12:00:00.000Z')
    expect(normaliseTimestamp('2026-12-01T09:30:00+00:00')).toBe('2026-12-01T09:30:00.000Z')
  })

  it('refreshes expired tokens and keeps the refresh token if not rotated', async () => {
    const { impl } = fakeFetch(() => ({ body: { access_token: 'at-2', expires_in: 3600 } }))
    const tl = new TrueLayerProvider({ clientId: 'c', clientSecret: 's', environment: 'sandbox', fetchImpl: impl, sleep: noSleep })
    const next = await tl.refresh({ accessToken: 'old', refreshToken: 'rt', expiresAt: new Date(Date.now() - 1000).toISOString() })
    expect(next).toMatchObject({ accessToken: 'at-2', refreshToken: 'rt' })
  })

  it('reports expired consent from invalid_grant', async () => {
    const { impl } = fakeFetch(() => ({ status: 400, body: { error: 'invalid_grant', error_description: 'expired' } }))
    const tl = new TrueLayerProvider({ clientId: 'c', clientSecret: 's', environment: 'sandbox', fetchImpl: impl, sleep: noSleep })
    await expect(tl.refresh({ accessToken: 'a', refreshToken: 'r', expiresAt: null })).rejects.toMatchObject({ kind: 'consent_expired' })
  })

  const providerList = [
    { provider_id: 'oauth-monzo', display_name: 'Monzo', country: 'uk' },
    { provider_id: 'ob-monzo', display_name: 'Monzo', country: 'uk' },
    { provider_id: 'ob-santander-business', display_name: 'Santander Business', country: 'uk' },
    { provider_id: 'ob-santander', display_name: 'Santander', country: 'uk' },
    { provider_id: 'ob-barclays', display_name: 'Barclays', country: 'uk' },
  ]

  it('picks the personal Open Banking provider for each bank', () => {
    expect(pickProvider('monzo', providerList)?.provider_id).toBe('ob-monzo')
    expect(pickProvider('santander', providerList)?.provider_id).toBe('ob-santander')
    expect(pickProvider('revolut', providerList)).toBeNull()
    expect(pickProvider('manual', providerList)).toBeNull()
  })

  it('finds the personal provider for each newer bank and skips business variants', () => {
    // Names and ids as TrueLayer's live UK list returns them (checked 9 Dec 2026).
    const live = [
      ['ob-starling', 'Starling'],
      ['ob-natwest', 'NatWest'],
      ['ob-natwest-business', 'NatWest Bankline'],
      ['ob-lloyds', 'Lloyds'],
      ['ob-lloyds-business', 'Lloyds Business'],
      ['ob-hsbc', 'HSBC'],
      ['ob-hsbc-business', 'HSBC Business'],
      ['ob-first-direct', 'first direct'],
      ['ob-nationwide', 'Nationwide'],
      ['ob-barclays', 'Barclays'],
      ['ob-barclays-business', 'Barclays Business'],
      ['ob-barclaycard', 'Barclaycard'],
    ].map(([provider_id, display_name]) => ({ provider_id, display_name }))
    expect(pickProvider('starling', live)?.provider_id).toBe('ob-starling')
    expect(pickProvider('natwest', live)?.provider_id).toBe('ob-natwest')
    expect(pickProvider('lloyds', live)?.provider_id).toBe('ob-lloyds')
    expect(pickProvider('hsbc', live)?.provider_id).toBe('ob-hsbc')
    expect(pickProvider('nationwide', live)?.provider_id).toBe('ob-nationwide')
    expect(pickProvider('barclays', live)?.provider_id).toBe('ob-barclays')
    // Business-only list: never connect a personal user to business banking.
    expect(pickProvider('natwest', live.filter((p) => p.provider_id !== 'ob-natwest'))).toBeNull()
    // Chase UK has no Open Banking provider; it is import-only.
    expect(pickProvider('chase', live)).toBeNull()
    expect(new TrueLayerProvider({ clientId: 'c', clientSecret: 's', environment: 'live' }).supports('chase')).toBe(false)
  })

  it('live auth links skip the bank picker using the listed provider id', async () => {
    const { impl, calls } = fakeFetch((url) => (url.pathname === '/api/providers' ? { body: providerList } : { status: 404 }))
    const tl = new TrueLayerProvider({ clientId: 'live-ledger', clientSecret: 's', environment: 'live', fetchImpl: impl, sleep: noSleep })
    const url = new URL(await tl.createAuthLink({ bank: 'santander', state: 'st', redirectUri: 'https://x.test/cb', consentDays: 90 }))
    expect(url.origin).toBe('https://auth.truelayer.com')
    expect(url.searchParams.get('provider_id')).toBe('ob-santander')
    expect(url.searchParams.get('providers')).toContain('uk-ob-all')
    const list = calls.find((c) => c.url.pathname === '/api/providers')!
    expect(list.url.searchParams.get('clientId')).toBe('live-ledger')
    expect(list.url.searchParams.get('country')).toBe('uk')
    // Bank not offered → no preselection, user picks on TrueLayer's screen.
    const fallback = new URL(await tl.createAuthLink({ bank: 'revolut', state: 'st', redirectUri: 'https://x.test/cb', consentDays: 90 }))
    expect(fallback.searchParams.get('provider_id')).toBeNull()
  })

  it('still builds a live auth link if the providers list is unreachable', async () => {
    const { impl } = fakeFetch(() => ({ status: 503 }))
    const tl = new TrueLayerProvider({ clientId: 'c', clientSecret: 's', environment: 'live', fetchImpl: impl, sleep: noSleep })
    const url = new URL(await tl.createAuthLink({ bank: 'monzo', state: 'st', redirectUri: 'https://x.test/cb', consentDays: 90 }))
    expect(url.searchParams.get('provider_id')).toBeNull()
    expect(url.searchParams.get('state')).toBe('st')
  })
})

// ---------------------------------------------------------------------------
// Sync engine with a scripted provider
// ---------------------------------------------------------------------------

class ScriptedProvider implements BankProvider {
  readonly name = 'truelayer' as const
  readonly environment = 'sandbox' as const
  feed: NormalisedTransaction[] = []
  balance = 100000
  failWith: ProviderError | null = null
  revoked = false
  supports() {
    return true
  }
  async createAuthLink(input: { state: string }) {
    return `https://auth.example/?state=${input.state}`
  }
  async exchangeCode() {
    return {
      tokens: { accessToken: 'AT-plain', refreshToken: 'RT-plain', expiresAt: new Date(Date.now() + 3600_000).toISOString() },
      meta: { providerConnectionId: 'cred-1', consentExpiresAt: new Date(Date.now() + 90 * 864e5).toISOString() },
    }
  }
  async refresh(t: ProviderTokens) {
    if (this.failWith) throw this.failWith
    return t
  }
  async listAccounts() {
    return [{ providerAccountId: 'pa-1', apiId: 'pa-1', name: 'Current Account', type: 'current' as const, currency: 'GBP', mask: '4821' }]
  }
  async getBalance() {
    return { currentMinor: this.balance, availableMinor: null, currency: 'GBP', asOf: new Date().toISOString() }
  }
  async getTransactions(_t?: unknown, _id?: unknown, _from?: Date): Promise<NormalisedTransaction[]> {
    void [_t, _id, _from]
    return this.feed
  }
  async revoke() {
    this.revoked = true
  }
}

async function setup() {
  const repo = new MemoryRepository()
  const provider = new ScriptedProvider()
  const deps: SyncDeps = { repo, providerFor: () => provider, tokenKey: await importTokenKey(generateKeyBase64()) }
  return { repo, provider, deps }
}

const tx = (id: string, amountMinor: number, merchantName: string, status: 'booked' | 'pending' = 'booked', daysAgo = 2): NormalisedTransaction => ({
  providerTxId: id,
  status,
  bookedAt: new Date(Date.now() - daysAgo * 864e5).toISOString(),
  amountMinor,
  currency: 'GBP',
  merchantName,
  description: merchantName.toUpperCase(),
})

describe('sync engine', () => {
  it('connects, stores tokens encrypted, links the existing manual account and imports', async () => {
    const { repo, provider, deps } = await setup()
    // A Monzo account the user already filled from statements
    await repo.upsertAccounts('u1', [
      {
        account: { id: 'manual-1', connectionId: null, bank: 'monzo', name: 'Monzo (imported)', type: 'current', currency: 'GBP', balanceMinor: 0, mask: null, includeInTotals: true, lastSyncedAt: null },
        providerAccountId: null,
      },
    ])
    await repo.saveTransactions('u1', [
      {
        id: 'csv-tx',
        accountId: 'manual-1',
        providerTxId: 'csv:abc:1',
        status: 'booked',
        bookedAt: new Date(Date.now() - 2 * 864e5).toISOString(),
        amountMinor: -1234,
        currency: 'GBP',
        baseAmountMinor: -1234,
        merchantName: 'Tesco',
        description: 'TESCO',
        categoryId: 'groceries',
        categorySource: 'builtin_merchant',
        confidence: 0.94,
        needsReview: false,
        kind: 'expense',
        excluded: false,
        personal: true,
        notes: 'my note',
        isManual: false,
        transferPairId: null,
        importBatchId: 'batch-1',
        createdAt: '',
        updatedAt: '',
      },
    ], [])
    provider.feed = [tx('tl:t1', -1234, 'Tesco'), tx('tl:t2', -899, 'Spotify'), tx('tl:p:x', -425, 'Pret A Manger', 'pending', 0)]

    const { url } = await connectBank(deps, { userId: 'u1', bank: 'monzo', provider: 'truelayer', redirectUri: 'https://cb' })
    const state = new URL(url).searchParams.get('state')!
    const done = await completeConnection(deps, { code: 'c', state, redirectUri: 'https://cb' })

    expect(done.sync).toMatchObject({ status: 'success', inserted: 2 })
    const secrets = repo.secrets.get(done.connectionId)!
    expect(JSON.stringify(secrets)).not.toContain('AT-plain')
    expect(JSON.stringify(secrets)).not.toContain('RT-plain')
    const acc = repo.accounts.get('manual-1')!
    expect(acc).toMatchObject({ connectionId: done.connectionId, balanceMinor: 100000, mask: '4821' })
    // The statement copy of the Tesco purchase was adopted, keeping the note
    const tesco = [...repo.transactions.values()].filter((t) => t.amountMinor === -1234)
    expect(tesco).toHaveLength(1)
    expect(tesco[0]).toMatchObject({ id: 'csv-tx', providerTxId: 'tl:t1', notes: 'my note', importBatchId: null })
    expect(repo.connections.get(done.connectionId)!.status).toBe('connected')
  })

  it('never takes over a hand-tracked savings account the bank does not share', async () => {
    const { repo, deps } = await setup()
    await repo.upsertAccounts('u1', [
      {
        account: { id: 'manual-savings', connectionId: null, bank: 'revolut', name: 'Revolut Savings', type: 'savings', currency: 'GBP', balanceMinor: 250000, mask: null, includeInTotals: true, lastSyncedAt: null },
        providerAccountId: null,
      },
    ])
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'revolut', provider: 'truelayer', redirectUri: 'https://cb' })
    const done = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    expect(repo.accounts.get('manual-savings')).toMatchObject({ connectionId: null, balanceMinor: 250000, type: 'savings' })
    const connected = [...repo.accounts.values()].filter((a) => a.connectionId === done.connectionId)
    expect(connected).toHaveLength(1)
    expect(connected[0]).toMatchObject({ type: 'current', bank: 'revolut' })
  })

  it('auth states are single-use', async () => {
    const { deps } = await setup()
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'monzo', provider: 'truelayer', redirectUri: 'https://cb' })
    const state = new URL(url).searchParams.get('state')!
    await completeConnection(deps, { code: 'c', state, redirectUri: 'https://cb' })
    await expect(completeConnection(deps, { code: 'c', state, redirectUri: 'https://cb' })).rejects.toThrow(/expired or was already used/)
  })

  it('re-sync is idempotent and promotes pending to booked', async () => {
    const { repo, provider, deps } = await setup()
    provider.feed = [tx('tl:a', -500, 'Pret A Manger', 'pending', 1)]
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'monzo', provider: 'truelayer', redirectUri: 'https://cb' })
    const { connectionId } = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    expect(repo.transactions.size).toBe(1)

    const again = await syncConnection(deps, connectionId, 'manual')
    expect(again).toMatchObject({ status: 'success', inserted: 0 })

    provider.feed = [tx('tl:b', -525, 'Pret A Manger', 'booked', 0)] // settled with a new id + tip
    const settled = await syncConnection(deps, connectionId, 'manual')
    expect(settled).toMatchObject({ inserted: 0, updated: 1 })
    expect([...repo.transactions.values()]).toMatchObject([{ status: 'booked', amountMinor: -525, providerTxId: 'tl:b' }])
  })

  it('marks the connection expired when consent has lapsed and records the run', async () => {
    const { repo, provider, deps } = await setup()
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'santander', provider: 'truelayer', redirectUri: 'https://cb' })
    const { connectionId } = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    provider.failWith = new ProviderError('consent_expired', 'expired')
    const r = await syncConnection(deps, connectionId, 'scheduled')
    expect(r.status).toBe('error')
    expect(repo.connections.get(connectionId)).toMatchObject({ status: 'expired', lastSyncError: expect.stringMatching(/reconnect/) })
    expect(repo.runs.at(-1)!.result!.status).toBe('error')
  })

  it('temporary failures leave the connection retryable', async () => {
    const { repo, provider, deps } = await setup()
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'revolut', provider: 'truelayer', redirectUri: 'https://cb' })
    const { connectionId } = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    provider.failWith = new ProviderError('temporary', 'down')
    await syncConnection(deps, connectionId, 'scheduled')
    expect(repo.connections.get(connectionId)!.status).toBe('error')
    provider.failWith = null
    await repo.updateConnection(connectionId, { lastSyncedAt: new Date(Date.now() - 7 * 3600_000).toISOString() })
    // Straight after a failure the background job leaves the bank alone…
    expect(await syncDueConnections(deps)).toEqual({ synced: 0, failed: 0, postponed: 0 })
    // …and tries again two hours later.
    repo.runs.at(-1)!.startedAt = new Date(Date.now() - 2 * 3600_000).toISOString()
    expect(await syncDueConnections(deps)).toEqual({ synced: 1, failed: 0, postponed: 0 })
    expect(repo.connections.get(connectionId)!.status).toBe('connected')
  })

  it('background sync follows each person\'s settings', async () => {
    const { repo, deps } = await setup()
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'monzo', provider: 'truelayer', redirectUri: 'https://cb' })
    const { connectionId } = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    const lastSynced = (hours: number) => repo.updateConnection(connectionId, { lastSyncedAt: new Date(Date.now() - hours * 3600_000).toISOString() })
    const synced = async () => (await syncDueConnections(deps)).synced

    expect(await synced()).toBe(0) // just connected
    await lastSynced(5.5)
    expect(await synced()).toBe(0)
    await lastSynced(5.99) // the timer runs a moment early
    expect(await synced()).toBe(1)
    expect(repo.runs.at(-1)!.trigger).toBe('scheduled')

    repo.syncPreferences.set('u1', { autoSync: true, intervalHours: 24 })
    await lastSynced(12)
    expect(await synced()).toBe(0)
    await lastSynced(24)
    expect(await synced()).toBe(1)

    repo.syncPreferences.set('u1', { autoSync: false, intervalHours: 6 })
    await lastSynced(100)
    expect(await synced()).toBe(0)
    repo.syncPreferences.clear()
    await repo.updateConnection(connectionId, { status: 'expired' })
    expect(await synced()).toBe(0)
  })

  it('background sync stops starting banks when it runs out of time, and one bank failing does not stop the next', async () => {
    const { repo, provider, deps } = await setup()
    const add = async (bank: 'monzo' | 'revolut') => {
      const { url } = await connectBank(deps, { userId: 'u1', bank, provider: 'truelayer', redirectUri: 'https://cb' })
      const { connectionId } = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
      await repo.updateConnection(connectionId, { lastSyncedAt: new Date(Date.now() - 7 * 3600_000).toISOString() })
    }
    await add('monzo')
    await add('revolut')
    provider.failWith = new ProviderError('temporary', 'down')
    expect(await syncDueConnections(deps)).toEqual({ synced: 0, failed: 2, postponed: 0 })
    provider.failWith = null
    for (const r of repo.runs) r.startedAt = new Date(Date.now() - 3 * 3600_000).toISOString()
    let clock = Date.now()
    const slow = { ...deps, now: () => new Date((clock += 30_000)) }
    expect(await syncDueConnections(slow)).toMatchObject({ synced: 1, postponed: 1 })
  })

  it('two refreshes of the same bank at once do the work only once', async () => {
    const { repo, deps } = await setup()
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'monzo', provider: 'truelayer', redirectUri: 'https://cb' })
    const { connectionId } = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    const other = await repo.startSyncRun('u1', connectionId, 'scheduled')
    const before = repo.runs.length
    let polls = 0
    const sleep = async () => {
      if (++polls === 3) await repo.finishSyncRun(other, { status: 'success', inserted: 4, updated: 0, error: null })
    }
    expect(await syncConnection({ ...deps, sleep }, connectionId, 'manual')).toMatchObject({ status: 'success' })
    expect(polls).toBe(3)
    expect(repo.runs).toHaveLength(before)

    // A run that was cut off long ago doesn't hold anything up.
    await repo.startSyncRun('u1', connectionId, 'scheduled')
    repo.runs.at(-1)!.startedAt = new Date(Date.now() - 10 * 60_000).toISOString()
    expect(await syncConnection({ ...deps, sleep: async () => expect.fail('should not wait') }, connectionId, 'manual')).toMatchObject({ status: 'success' })
    expect(repo.runs).toHaveLength(before + 2)
  })

  it('disconnect revokes at the provider and deletes stored tokens', async () => {
    const { repo, provider, deps } = await setup()
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'monzo', provider: 'truelayer', redirectUri: 'https://cb' })
    const { connectionId } = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    await expect(disconnectBank(deps, { userId: 'someone-else', connectionId })).rejects.toThrow(/not found/)
    await disconnectBank(deps, { userId: 'u1', connectionId })
    expect(provider.revoked).toBe(true)
    expect(repo.secrets.has(connectionId)).toBe(false)
    expect(repo.connections.get(connectionId)!.status).toBe('disconnected')
    expect((await syncConnection(deps, connectionId, 'manual')).status).toBe('error')
  })
})

// ---------------------------------------------------------------------------
import { createBackgroundSyncHandler, createBankHandler, createCallbackHandler, type HandlerConfig } from './handlers'

describe('HTTP handlers', () => {
  async function makeHandlers() {
    const { repo, provider, deps } = await setup()
    const cfg: HandlerConfig = {
      sync: deps,
      provider: 'truelayer',
      environment: 'sandbox',
      callbackUrl: 'https://proj.supabase.co/functions/v1/bank-callback',
      cronSecret: 'cron-secret',
      getUserId: async (auth) => (auth === 'Bearer user-1-token' ? 'u1' : auth === 'Bearer user-2-token' ? 'u2' : null),
      accounts: {
        verifyPassword: async (auth, password) => auth === 'Bearer user-1-token' && password === 'right-password',
        deleteUser: async (userId) => void deleted.push(userId),
      },
    }
    const deleted: string[] = []
    return { repo, provider, deleted, bank: createBankHandler(cfg), background: createBackgroundSyncHandler(cfg), callback: createCallbackHandler(cfg) }
  }
  const post = (body: unknown, token?: string, headers: Record<string, string> = {}) =>
    new Request('https://proj.supabase.co/functions/v1/bank', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
      body: JSON.stringify(body),
    })

  it('full flow: connect → bank redirect → callback page → sync → disconnect', async () => {
    const { bank, callback, provider, repo } = await makeHandlers()
    provider.feed = [tx('tl:1', -1000, 'Tesco')]
    expect((await bank(post({ action: 'connect', bank: 'monzo' }))).status).toBe(401)
    const r = await bank(post({ action: 'connect', bank: 'monzo' }, 'user-1-token'))
    const { url } = await r.json()
    const state = new URL(url).searchParams.get('state')!
    const page = await callback(new Request(`https://proj.supabase.co/functions/v1/bank-callback?code=abc&state=${state}`))
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('Imported 1 transactions')
    const connectionId = [...repo.connections.keys()][0]

    // Another user can't sync or disconnect it
    expect((await bank(post({ action: 'sync', connectionId }, 'user-2-token'))).status).toBe(404)
    expect((await bank(post({ action: 'disconnect', connectionId }, 'user-2-token'))).status).toBe(400)

    const s = await bank(post({ action: 'sync', connectionId }, 'user-1-token', { 'x-forwarded-for': '203.0.113.9', 'user-agent': 'Lara' }))
    expect(await s.json()).toMatchObject({ status: 'success', inserted: 0 })
    expect((await bank(post({ action: 'disconnect', connectionId }, 'user-1-token'))).status).toBe(200)
    expect(repo.connections.get(connectionId)!.status).toBe('disconnected')
  })

  it('deletes an account only with the right password and DELETE, revoking banks first', async () => {
    const { bank, callback, provider, repo, deleted } = await makeHandlers()
    const { url } = await (await bank(post({ action: 'connect', bank: 'monzo' }, 'user-1-token'))).json()
    await callback(new Request(`https://proj.supabase.co/functions/v1/bank-callback?code=abc&state=${new URL(url).searchParams.get('state')}`))
    const connectionId = [...repo.connections.keys()][0]

    expect((await bank(post({ action: 'delete_account', password: 'right-password', confirm: 'DELETE' }))).status).toBe(401)
    expect((await bank(post({ action: 'delete_account', password: 'right-password' }, 'user-1-token'))).status).toBe(400)
    expect((await bank(post({ action: 'delete_account', confirm: 'DELETE' }, 'user-1-token'))).status).toBe(400)
    expect((await bank(post({ action: 'delete_account', password: 'wrong', confirm: 'DELETE' }, 'user-1-token'))).status).toBe(403)
    // Another user's password check fails and their request can't touch user 1's data
    expect((await bank(post({ action: 'delete_account', password: 'right-password', confirm: 'DELETE' }, 'user-2-token'))).status).toBe(403)
    expect(deleted).toEqual([])
    expect(repo.secrets.has(connectionId)).toBe(true)

    const ok = await bank(post({ action: 'delete_account', password: 'right-password', confirm: 'DELETE' }, 'user-1-token'))
    expect(ok.status).toBe(200)
    expect(deleted).toEqual(['u1'])
    expect(provider.revoked).toBe(true)
    expect(repo.secrets.has(connectionId)).toBe(false)
  })

  it('validates input and protects the scheduled-sync entry point', async () => {
    const { bank, background } = await makeHandlers()
    expect((await bank(post({ action: 'connect', bank: 'chase' }, 'user-1-token'))).status).toBe(400)
    expect((await bank(post({ action: 'sync', connectionId: "1' or 1=1" }, 'user-1-token'))).status).toBe(400)
    expect((await bank(post({ action: 'status' }, 'user-1-token')).then((r) => r.json()))).toMatchObject({ provider: 'truelayer', environment: 'sandbox' })
    // The background job has its own door; the secret opens nothing here.
    expect((await bank(post({}, undefined, { 'x-cron-secret': 'cron-secret' }))).status).toBe(401)
    expect((await background(post({}))).status).toBe(401)
    expect((await background(post({}, undefined, { 'x-cron-secret': 'nope' }))).status).toBe(401)
    expect(await (await background(post({}, undefined, { 'x-cron-secret': 'cron-secret' }))).json()).toEqual({ synced: 0, failed: 0, postponed: 0 })
  })

  it('callback escapes untrusted text and rejects replayed links', async () => {
    const { callback } = await makeHandlers()
    const res = await callback(new Request('https://x/bank-callback?code=a&state=<script>alert(1)</script>xxxxxxxxxxxx'))
    const html = await res.text()
    expect(res.status).toBe(400)
    expect(html).not.toContain('<script>')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
  })
})

describe('first sync history fallback', () => {
  it('retries with ~90 days when the bank rejects a long first-sync range', async () => {
    const { repo, provider, deps } = await setup()
    const calls: Date[] = []
    provider.getTransactions = async (_t: unknown, _id: unknown, from: Date) => {
      calls.push(from)
      if (calls.length === 1) throw new ProviderError('invalid_request', 'invalid_date_range')
      return [tx('tl:z', -100, 'Tesco')]
    }
    const { url } = await connectBank(deps, { userId: 'u1', bank: 'monzo', provider: 'truelayer', redirectUri: 'https://cb' })
    const done = await completeConnection(deps, { code: 'c', state: new URL(url).searchParams.get('state')!, redirectUri: 'https://cb' })
    expect(done.sync).toMatchObject({ status: 'success', inserted: 1 })
    const days = (Date.now() - calls[1].getTime()) / 864e5
    expect(Math.round(days)).toBe(89)
    expect(repo.transactions.size).toBe(1)
  })
})
