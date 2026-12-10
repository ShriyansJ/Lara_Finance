/**
 * In-memory ServerRepository — used by tests and the local sandbox script.
 * Mirrors the Supabase implementation's behaviour (single-use auth states,
 * per-connection account mapping) without a database.
 */
import type { Account, MerchantRule, Transaction } from '../src/domain/types'
import type { AuthState, ServerConnection, ServerRepository, StoredSecrets, SyncPreferences, SyncRunInfo, SyncRunResult, SyncTrigger } from './sync'

export class MemoryRepository implements ServerRepository {
  states = new Map<string, AuthState>()
  connections = new Map<string, ServerConnection>()
  secrets = new Map<string, StoredSecrets>()
  accounts = new Map<string, Account>()
  accountProviderIds = new Map<string, string>() // accountId → providerAccountId
  transactions = new Map<string, Transaction>()
  rules: MerchantRule[] = []
  now = () => new Date()
  syncPreferences = new Map<string, SyncPreferences>()
  runs: { startedAt: string; id: string; userId: string; connectionId: string; trigger: SyncTrigger; result?: SyncRunResult }[] = []
  reviewThreshold = 0.6
  private seq = 0

  async createAuthState(s: AuthState) {
    this.states.set(s.state, s)
  }
  async consumeAuthState(state: string) {
    const s = this.states.get(state) ?? null
    this.states.delete(state)
    return s
  }
  async createConnection(c: Omit<ServerConnection, 'id'>) {
    const conn = { ...c, id: crypto.randomUUID() }
    this.connections.set(conn.id, conn)
    return conn
  }
  async getConnection(id: string) {
    return this.connections.get(id) ?? null
  }
  async updateConnection(id: string, patch: Partial<ServerConnection>) {
    const c = this.connections.get(id)
    if (c) this.connections.set(id, { ...c, ...patch })
  }
  async listConnectionsDueForSync(olderThan: string) {
    return [...this.connections.values()].filter(
      (c) => (c.status === 'connected' || c.status === 'expiring_soon' || c.status === 'error') && (!c.lastSyncedAt || c.lastSyncedAt < olderThan),
    )
  }
  async listConnectionsForUser(userId: string) {
    return [...this.connections.values()].filter((c) => c.userId === userId)
  }
  async getSecrets(id: string) {
    return this.secrets.get(id) ?? null
  }
  async saveSecrets(id: string, s: StoredSecrets) {
    this.secrets.set(id, s)
  }
  async deleteSecrets(id: string) {
    this.secrets.delete(id)
  }
  async listAccounts(userId: string) {
    void userId
    return [...this.accounts.values()]
  }
  async upsertAccounts(_userId: string, items: { account: Account; providerAccountId: string | null }[]) {
    for (const { account, providerAccountId } of items) {
      this.accounts.set(account.id, account)
      if (providerAccountId) this.accountProviderIds.set(account.id, providerAccountId)
    }
  }
  async getProviderAccountIds(connectionId: string) {
    const m = new Map<string, string>()
    for (const a of this.accounts.values()) {
      const pid = this.accountProviderIds.get(a.id)
      if (a.connectionId === connectionId && pid) m.set(pid, a.id)
    }
    return m
  }
  async loadTransactions(_userId: string, since: string) {
    return [...this.transactions.values()].filter((t) => t.bookedAt >= since)
  }
  async saveTransactions(_userId: string, upserts: Transaction[], deleteIds: string[]) {
    for (const t of upserts) this.transactions.set(t.id, t)
    for (const id of deleteIds) this.transactions.delete(id)
  }
  async getRules() {
    return this.rules
  }
  async getReviewThreshold() {
    return this.reviewThreshold
  }
  async getSyncPreferences(userId: string) {
    return this.syncPreferences.get(userId) ?? { autoSync: true, intervalHours: 6 }
  }
  async latestSyncRun(connectionId: string): Promise<SyncRunInfo | null> {
    const r = this.runs.filter((x) => x.connectionId === connectionId).at(-1)
    return r ? { startedAt: r.startedAt, status: r.result?.status ?? 'running' } : null
  }
  async startSyncRun(userId: string, connectionId: string, trigger: SyncTrigger) {
    const id = `run-${++this.seq}`
    this.runs.push({ startedAt: this.now().toISOString(), id, userId, connectionId, trigger })
    return id
  }
  async finishSyncRun(runId: string, result: SyncRunResult) {
    const r = this.runs.find((x) => x.id === runId)
    if (r) r.result = result
  }
}
