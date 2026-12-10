/**
 * Bank sync engine (runs on the server only).
 *
 *   connectBank()      → builds the provider's consent link (with a single-use state)
 *   completeConnection → callback: exchange code, store encrypted tokens, link accounts, first sync
 *   syncConnection()   → refresh tokens, fetch balances + transactions, de-duplicate,
 *                        categorise, detect transfers, save, record a sync run
 *   syncDueConnections() → the background job: refresh every bank whose turn it is
 *   disconnectBank()   → revoke at the provider and delete stored tokens
 *
 * It depends only on the ServerRepository interface (database access) and the
 * BankProvider interface (bank access), so it is tested with in-memory fakes and
 * runs unchanged in Supabase Edge Functions.
 */
import { differenceInCalendarDays, subDays, subMonths } from 'date-fns'
import type { Account, BankId, ConnectionStatus, MerchantRule, Transaction } from '../src/domain/types'
import { importProviderTransactions, type ProviderTransaction } from '../src/domain/pipeline'
import { decryptToken, encryptToken, randomState } from './crypto'
import { ProviderError, type BankProvider, type ConnectionMeta, type NormalisedAccount, type ProviderName, type ProviderTokens, type PsuContext } from './providers/types'

// ---------------------------------------------------------------------------
// Persistence contract
// ---------------------------------------------------------------------------

export interface ServerConnection {
  id: string
  userId: string
  bank: BankId
  provider: ProviderName
  status: ConnectionStatus
  consentExpiresAt: string | null
  providerConnectionId: string | null
  lastSyncedAt: string | null
  lastSyncError: string | null
}

export interface StoredSecrets {
  encryptedAccessToken: string
  encryptedRefreshToken: string | null
  tokenExpiresAt: string | null
}

export interface AuthState {
  state: string
  userId: string
  provider: ProviderName
  bank: BankId
  /** Set when renewing consent for an existing connection. */
  connectionId: string | null
  expiresAt: string
}

export type SyncTrigger = 'scheduled' | 'manual' | 'reauth'

export interface SyncRunResult {
  status: 'success' | 'error'
  inserted: number
  updated: number
  error: string | null
}

/** A person's choices in Settings → Sync. */
export interface SyncPreferences {
  autoSync: boolean
  intervalHours: number
}

export interface SyncRunInfo {
  startedAt: string
  status: 'running' | 'success' | 'error'
}

export interface ServerRepository {
  createAuthState(s: AuthState): Promise<void>
  /** Returns and deletes the state (single use). */
  consumeAuthState(state: string): Promise<AuthState | null>

  createConnection(c: Omit<ServerConnection, 'id'>): Promise<ServerConnection>
  getConnection(id: string): Promise<ServerConnection | null>
  updateConnection(id: string, patch: Partial<Omit<ServerConnection, 'id' | 'userId'>>): Promise<void>
  listConnectionsDueForSync(olderThan: string): Promise<ServerConnection[]>
  listConnectionsForUser(userId: string): Promise<ServerConnection[]>

  getSecrets(connectionId: string): Promise<StoredSecrets | null>
  saveSecrets(connectionId: string, s: StoredSecrets): Promise<void>
  deleteSecrets(connectionId: string): Promise<void>

  listAccounts(userId: string): Promise<Account[]>
  /** Accounts carry providerAccountId via the map key. */
  upsertAccounts(userId: string, accounts: { account: Account; providerAccountId: string | null }[]): Promise<void>
  getProviderAccountIds(connectionId: string): Promise<Map<string, string>> // providerAccountId → account id

  loadTransactions(userId: string, since: string): Promise<Transaction[]>
  saveTransactions(userId: string, upserts: Transaction[], deleteIds: string[]): Promise<void>
  getRules(userId: string): Promise<MerchantRule[]>
  getReviewThreshold(userId: string): Promise<number>
  getSyncPreferences(userId: string): Promise<SyncPreferences>

  startSyncRun(userId: string, connectionId: string, trigger: SyncTrigger): Promise<string>
  finishSyncRun(runId: string, result: SyncRunResult): Promise<void>
  latestSyncRun(connectionId: string): Promise<SyncRunInfo | null>
}

export interface SyncDeps {
  repo: ServerRepository
  providerFor: (name: ProviderName) => BankProvider
  tokenKey: CryptoKey
  now?: () => Date
  newId?: () => string
  sleep?: (ms: number) => Promise<void>
}

const STATE_TTL_MINUTES = 15
const FIRST_SYNC_MONTHS = 24
const OVERLAP_DAYS = 10
const EXPIRING_SOON_DAYS = 7

/** A run older than this that never finished was cut off; don't wait for it. */
const RUN_STALE_MS = 2 * 60_000
const RUN_WAIT_MS = 30_000
/** After a failed attempt, leave the bank alone for a while (banks allow only ~4 unattended visits a day). */
const RETRY_AFTER_MS = 2 * 3600_000
/** The timer isn't exact: without some slack, "every 6 hours" would drift to 6½. */
const TIMER_SLACK_MS = 10 * 60_000
/** Start no new bank after this long, so the function is never cut off mid-sync. The rest wait for the next run. */
const JOB_BUDGET_MS = 75_000

const nowOf = (d: SyncDeps) => d.now?.() ?? new Date()
const idOf = (d: SyncDeps) => d.newId?.() ?? crypto.randomUUID()

async function sealTokens(d: SyncDeps, connectionId: string, t: ProviderTokens): Promise<StoredSecrets> {
  return {
    encryptedAccessToken: await encryptToken(d.tokenKey, t.accessToken, connectionId),
    encryptedRefreshToken: t.refreshToken ? await encryptToken(d.tokenKey, t.refreshToken, connectionId) : null,
    tokenExpiresAt: t.expiresAt,
  }
}

async function openTokens(d: SyncDeps, connectionId: string, s: StoredSecrets): Promise<ProviderTokens> {
  return {
    accessToken: await decryptToken(d.tokenKey, s.encryptedAccessToken, connectionId),
    refreshToken: s.encryptedRefreshToken ? await decryptToken(d.tokenKey, s.encryptedRefreshToken, connectionId) : null,
    expiresAt: s.tokenExpiresAt,
  }
}

function statusForConsent(expiresAt: string | null, now: Date): ConnectionStatus {
  if (!expiresAt) return 'connected'
  const days = differenceInCalendarDays(new Date(expiresAt), now)
  if (days < 0) return 'expired'
  return days <= EXPIRING_SOON_DAYS ? 'expiring_soon' : 'connected'
}

// ---------------------------------------------------------------------------
// 1. Start a connection
// ---------------------------------------------------------------------------

export async function connectBank(
  d: SyncDeps,
  input: { userId: string; bank: BankId; provider: ProviderName; redirectUri: string; connectionId?: string | null },
): Promise<{ url: string }> {
  if (input.bank === 'manual') throw new ProviderError('invalid_request', 'Choose a bank to connect')
  const provider = d.providerFor(input.provider)
  if (!provider.supports(input.bank)) throw new ProviderError('invalid_request', `${input.bank} is not supported by ${input.provider}`)
  if (input.connectionId) {
    const existing = await d.repo.getConnection(input.connectionId)
    if (!existing || existing.userId !== input.userId) throw new ProviderError('invalid_request', 'Connection not found')
  }
  const state = randomState()
  await d.repo.createAuthState({
    state,
    userId: input.userId,
    provider: input.provider,
    bank: input.bank,
    connectionId: input.connectionId ?? null,
    expiresAt: new Date(nowOf(d).getTime() + STATE_TTL_MINUTES * 60_000).toISOString(),
  })
  const url = await provider.createAuthLink({ bank: input.bank, state, redirectUri: input.redirectUri, consentDays: 90 })
  return { url }
}

// ---------------------------------------------------------------------------
// 2. Finish a connection (provider redirected back with ?code&state)
// ---------------------------------------------------------------------------

export async function completeConnection(
  d: SyncDeps,
  input: { code: string; state: string; redirectUri: string },
): Promise<{ connectionId: string; userId: string; sync: SyncRunResult }> {
  const st = await d.repo.consumeAuthState(input.state)
  if (!st) throw new ProviderError('invalid_request', 'This link has expired or was already used — start the connection again from the app.')
  if (new Date(st.expiresAt) < nowOf(d)) throw new ProviderError('invalid_request', 'The connection took too long — please try again.')

  const provider = d.providerFor(st.provider)
  const { tokens, meta } = await provider.exchangeCode(input.code, input.redirectUri)
  const now = nowOf(d)

  let connectionId = st.connectionId
  if (connectionId) {
    await d.repo.updateConnection(connectionId, {
      status: statusForConsent(meta.consentExpiresAt, now),
      consentExpiresAt: meta.consentExpiresAt,
      providerConnectionId: meta.providerConnectionId,
      lastSyncError: null,
    })
  } else {
    const created = await d.repo.createConnection({
      userId: st.userId,
      bank: st.bank,
      provider: st.provider,
      status: statusForConsent(meta.consentExpiresAt, now),
      consentExpiresAt: meta.consentExpiresAt,
      providerConnectionId: meta.providerConnectionId,
      lastSyncedAt: null,
      lastSyncError: null,
    })
    connectionId = created.id
  }
  await d.repo.saveSecrets(connectionId, await sealTokens(d, connectionId, tokens))

  // Link provider accounts to the user's accounts (including ones previously filled from statements).
  const providerAccounts = await provider.listAccounts(tokens, meta)
  await linkAccounts(d, st.userId, connectionId, st.bank, providerAccounts)

  const sync = await syncConnection(d, connectionId, 'reauth')
  return { connectionId, userId: st.userId, sync }
}

/**
 * Match each provider account to an existing account:
 *   1. already linked to this connection (same providerAccountId) → keep
 *   2. exactly one manual account for the same bank + currency + type (+ last digits if both known) → link it
 *   3. otherwise create a new account
 */
async function linkAccounts(d: SyncDeps, userId: string, connectionId: string, bank: BankId, provider: NormalisedAccount[]) {
  const existing = await d.repo.listAccounts(userId)
  const linked = await d.repo.getProviderAccountIds(connectionId)
  const claimed = new Set<string>()
  const writes: { account: Account; providerAccountId: string | null }[] = []
  for (const pa of provider) {
    const already = linked.get(pa.providerAccountId)
    if (already) {
      claimed.add(already)
      continue
    }
    const candidates = existing.filter(
      (a) =>
        !a.connectionId &&
        !claimed.has(a.id) &&
        a.bank === bank &&
        a.currency === pa.currency &&
        // Same kind of account: a hand-tracked savings pot the bank doesn't
        // share (e.g. Revolut Savings) must never be taken over by a current account.
        a.type === pa.type &&
        (!a.mask || !pa.mask || a.mask === pa.mask),
    )
    const match = candidates.length === 1 ? candidates[0] : null
    const account: Account = match
      ? { ...match, connectionId, mask: match.mask ?? pa.mask }
      : {
          id: idOf(d),
          connectionId,
          bank,
          name: pa.name,
          type: pa.type,
          currency: pa.currency,
          balanceMinor: 0,
          balanceUpdatedAt: null,
          mask: pa.mask,
          includeInTotals: true,
          lastSyncedAt: null,
        }
    claimed.add(account.id)
    writes.push({ account, providerAccountId: pa.providerAccountId })
  }
  if (writes.length) await d.repo.upsertAccounts(userId, writes)
}

// ---------------------------------------------------------------------------
// 3. Sync
// ---------------------------------------------------------------------------

/**
 * If this bank is already being refreshed (the background job and the app can
 * coincide), wait for that run instead of saving the same payments twice.
 * Returns true when the other run succeeded, so there is nothing left to do.
 */
async function finishedByOtherRun(d: SyncDeps, connectionId: string): Promise<boolean> {
  const sleep = d.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let waited = 0
  for (;;) {
    const run = await d.repo.latestSyncRun(connectionId)
    const running = run?.status === 'running' && nowOf(d).getTime() - new Date(run.startedAt).getTime() < RUN_STALE_MS
    if (!running) return waited > 0 && run?.status === 'success'
    if (waited >= RUN_WAIT_MS) return false
    await sleep(1500)
    waited += 1500
  }
}

export async function syncConnection(
  d: SyncDeps,
  connectionId: string,
  trigger: SyncTrigger,
  psu?: PsuContext,
): Promise<SyncRunResult> {
  const conn = await d.repo.getConnection(connectionId)
  if (!conn) throw new ProviderError('invalid_request', 'Connection not found')
  if (conn.status === 'disconnected') return { status: 'error', inserted: 0, updated: 0, error: 'This bank is disconnected.' }

  if ((await finishedByOtherRun(d, conn.id)) && trigger !== 'reauth') return { status: 'success', inserted: 0, updated: 0, error: null }

  const now = nowOf(d)
  const runId = await d.repo.startSyncRun(conn.userId, conn.id, trigger)
  const fail = async (e: unknown): Promise<SyncRunResult> => {
    const pe = e instanceof ProviderError ? e : new ProviderError('temporary', 'Unexpected sync failure')
    const status: ConnectionStatus = pe.kind === 'consent_expired' || pe.kind === 'consent_revoked' ? 'expired' : 'error'
    await d.repo.updateConnection(conn.id, { status, lastSyncError: pe.userMessage })
    const result: SyncRunResult = { status: 'error', inserted: 0, updated: 0, error: pe.userMessage }
    await d.repo.finishSyncRun(runId, result)
    return result
  }

  try {
    if (conn.consentExpiresAt && new Date(conn.consentExpiresAt) < now) throw new ProviderError('consent_expired', 'Consent expired')
    const secrets = await d.repo.getSecrets(conn.id)
    if (!secrets) throw new ProviderError('consent_expired', 'No stored access for this connection')
    const provider = d.providerFor(conn.provider)
    let tokens = await openTokens(d, conn.id, secrets)
    const refreshed = await provider.refresh(tokens)
    if (refreshed !== tokens) {
      tokens = refreshed
      await d.repo.saveSecrets(conn.id, await sealTokens(d, conn.id, tokens))
    }
    const meta: ConnectionMeta = { providerConnectionId: conn.providerConnectionId, consentExpiresAt: conn.consentExpiresAt }

    const providerAccounts = await provider.listAccounts(tokens, meta)
    await linkAccounts(d, conn.userId, conn.id, conn.bank, providerAccounts)
    const idMap = await d.repo.getProviderAccountIds(conn.id)
    const accounts = new Map((await d.repo.listAccounts(conn.userId)).map((a) => [a.id, a]))

    const incoming: ProviderTransaction[] = []
    const accountUpdates: { account: Account; providerAccountId: string | null }[] = []
    let earliest = now
    for (const pa of providerAccounts) {
      const accountId = idMap.get(pa.providerAccountId)
      const account = accountId ? accounts.get(accountId) : undefined
      if (!account) continue
      const from = account.lastSyncedAt ? subDays(new Date(account.lastSyncedAt), OVERLAP_DAYS) : subMonths(now, FIRST_SYNC_MONTHS)
      if (from < earliest) earliest = from
      const balance = await provider.getBalance(tokens, pa.apiId, psu)
      let txs
      try {
        txs = await provider.getTransactions(tokens, pa.apiId, from, now, psu)
      } catch (e) {
        // Some banks reject long first-sync ranges ("invalid date range"); fall back to ~90 days.
        if (!(e instanceof ProviderError) || e.kind !== 'invalid_request' || account.lastSyncedAt) throw e
        txs = await provider.getTransactions(tokens, pa.apiId, subDays(now, 89), now, psu)
      }
      for (const t of txs) incoming.push({ accountId: account.id, ...t })
      accountUpdates.push({
        account: { ...account, balanceMinor: balance.currentMinor, balanceUpdatedAt: balance.asOf, lastSyncedAt: now.toISOString() },
        providerAccountId: pa.providerAccountId,
      })
    }

    // De-duplicate against everything recent (all accounts, so transfers between your banks pair up).
    const existing = await d.repo.loadTransactions(conn.userId, subDays(earliest, OVERLAP_DAYS).toISOString())
    const result = importProviderTransactions(existing, incoming, {
      rules: await d.repo.getRules(conn.userId),
      reviewThreshold: await d.repo.getReviewThreshold(conn.userId),
      now,
      idFactory: () => idOf(d),
      dropStalePending: true,
    })
    const before = new Set(existing)
    const upserts = result.transactions.filter((t) => !before.has(t))
    const kept = new Set(result.transactions.map((t) => t.id))
    const deletes = existing.filter((t) => !kept.has(t.id)).map((t) => t.id)
    await d.repo.saveTransactions(conn.userId, upserts, deletes)
    await d.repo.upsertAccounts(conn.userId, accountUpdates)

    await d.repo.updateConnection(conn.id, {
      status: statusForConsent(conn.consentExpiresAt, now),
      lastSyncedAt: now.toISOString(),
      lastSyncError: null,
    })
    const ok: SyncRunResult = { status: 'success', inserted: result.inserted, updated: result.updated, error: null }
    await d.repo.finishSyncRun(runId, ok)
    return ok
  } catch (e) {
    return fail(e)
  }
}

export interface BackgroundSyncReport {
  synced: number
  failed: number
  /** Out of time; the next run picks these up. */
  postponed: number
}

/**
 * The background job. A timer runs it every 30 minutes; each bank is refreshed
 * when its owner's chosen interval has passed (Settings → Sync), and not at all
 * if they switched automatic sync off.
 */
export async function syncDueConnections(d: SyncDeps): Promise<BackgroundSyncReport> {
  const started = nowOf(d).getTime()
  const report: BackgroundSyncReport = { synced: 0, failed: 0, postponed: 0 }
  const shortest = new Date(started - 6 * 3600_000 + TIMER_SLACK_MS).toISOString()
  const byUser = new Map<string, ServerConnection[]>()
  for (const c of await d.repo.listConnectionsDueForSync(shortest)) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), c])

  await Promise.all(
    [...byUser].map(async ([userId, connections]) => {
      try {
        const prefs = await d.repo.getSyncPreferences(userId)
        if (!prefs.autoSync) return
        // One bank at a time per person: each sync pairs transfers against what the previous one saved.
        for (const c of connections) {
          if (c.lastSyncedAt && started - new Date(c.lastSyncedAt).getTime() < prefs.intervalHours * 3600_000 - TIMER_SLACK_MS) continue
          const last = await d.repo.latestSyncRun(c.id)
          if (last && last.status !== 'success' && started - new Date(last.startedAt).getTime() < RETRY_AFTER_MS - TIMER_SLACK_MS) continue
          if (nowOf(d).getTime() - started > JOB_BUDGET_MS) {
            report.postponed++
            continue
          }
          const result = await syncConnection(d, c.id, 'scheduled')
          if (result.status === 'success') report.synced++
          else report.failed++
        }
      } catch {
        // One person's problem must not stop everyone else's banks.
        report.failed++
      }
    }),
  )
  return report
}

// ---------------------------------------------------------------------------
// 4. Disconnect
// ---------------------------------------------------------------------------

export async function disconnectBank(d: SyncDeps, input: { userId: string; connectionId: string }) {
  const conn = await d.repo.getConnection(input.connectionId)
  if (!conn || conn.userId !== input.userId) throw new ProviderError('invalid_request', 'Connection not found')
  const secrets = await d.repo.getSecrets(conn.id)
  if (secrets) {
    try {
      const tokens = await openTokens(d, conn.id, secrets)
      await d.providerFor(conn.provider).revoke(tokens, { providerConnectionId: conn.providerConnectionId, consentExpiresAt: conn.consentExpiresAt })
    } catch {
      // Revocation at the provider is best-effort; we still delete our copy of the tokens.
    }
  }
  await d.repo.deleteSecrets(conn.id)
  await d.repo.updateConnection(conn.id, { status: 'disconnected', consentExpiresAt: null })
}

/** Revokes every bank connection a user has (best-effort per connection). Used before deleting the account. */
export async function disconnectAllBanks(d: SyncDeps, userId: string) {
  for (const conn of await d.repo.listConnectionsForUser(userId)) {
    try {
      await disconnectBank(d, { userId, connectionId: conn.id })
    } catch {
      // Keep going: the account deletion removes the stored tokens anyway (cascade).
    }
  }
}
