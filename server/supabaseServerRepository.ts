/**
 * ServerRepository backed by Supabase, using the SERVICE ROLE key.
 *
 * The service role bypasses Row Level Security, so every query here filters by
 * user_id explicitly. This code only ever runs inside Supabase Edge Functions;
 * the service-role key never leaves the server.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Account, Transaction } from '../src/domain/types'
import * as m from '../src/data/mappers'
import type { AuthState, ServerConnection, ServerRepository, StoredSecrets, SyncRunResult, SyncTrigger } from './sync'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

function check<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw new Error(`Database error: ${(res.error as { message?: string }).message ?? 'unknown'}`)
  return res.data as T
}

const toConn = (r: Row): ServerConnection => ({
  id: r.id,
  userId: r.user_id,
  bank: r.bank,
  provider: r.provider,
  status: r.status,
  consentExpiresAt: r.consent_expires_at,
  providerConnectionId: r.provider_connection_id,
  lastSyncedAt: r.last_synced_at,
  lastSyncError: r.last_sync_error,
})

export class SupabaseServerRepository implements ServerRepository {
  constructor(private readonly db: SupabaseClient) {}

  async createAuthState(s: AuthState) {
    check(
      await this.db.from('bank_auth_states').insert({
        state: s.state,
        user_id: s.userId,
        provider: s.provider,
        bank: s.bank,
        connection_id: s.connectionId,
        expires_at: s.expiresAt,
      }),
    )
    // Housekeeping: drop expired states.
    await this.db.from('bank_auth_states').delete().lt('expires_at', new Date().toISOString())
  }

  async consumeAuthState(state: string): Promise<AuthState | null> {
    const rows = check(await this.db.rpc('consume_bank_auth_state', { p_state: state })) as Row[]
    const r = rows?.[0]
    return r ? { state: r.state, userId: r.user_id, provider: r.provider, bank: r.bank, connectionId: r.connection_id, expiresAt: r.expires_at } : null
  }

  async createConnection(c: Omit<ServerConnection, 'id'>) {
    const row = check(
      await this.db
        .from('bank_connections')
        .insert({
          user_id: c.userId,
          bank: c.bank,
          provider: c.provider,
          status: c.status,
          consent_expires_at: c.consentExpiresAt,
          provider_connection_id: c.providerConnectionId,
          last_synced_at: c.lastSyncedAt,
          last_sync_error: c.lastSyncError,
        })
        .select('*')
        .single(),
    )
    return toConn(row as unknown as Row)
  }

  async getConnection(id: string) {
    const row = check(await this.db.from('bank_connections').select('*').eq('id', id).maybeSingle())
    return row ? toConn(row as Row) : null
  }

  async updateConnection(id: string, p: Partial<Omit<ServerConnection, 'id' | 'userId'>>) {
    const patch: Row = {}
    if ('status' in p) patch.status = p.status
    if ('consentExpiresAt' in p) patch.consent_expires_at = p.consentExpiresAt
    if ('providerConnectionId' in p) patch.provider_connection_id = p.providerConnectionId
    if ('lastSyncedAt' in p) patch.last_synced_at = p.lastSyncedAt
    if ('lastSyncError' in p) patch.last_sync_error = p.lastSyncError ? p.lastSyncError.slice(0, 500) : null
    check(await this.db.from('bank_connections').update(patch).eq('id', id))
  }

  async listConnectionsDueForSync(olderThan: string) {
    const rows = check(
      await this.db
        .from('bank_connections')
        .select('*')
        .in('status', ['connected', 'expiring_soon', 'error'])
        .or(`last_synced_at.is.null,last_synced_at.lt.${olderThan}`)
        .limit(200),
    ) as Row[]
    return rows.map(toConn)
  }

  async listConnectionsForUser(userId: string) {
    const rows = check(await this.db.from('bank_connections').select('*').eq('user_id', userId)) as Row[]
    return rows.map(toConn)
  }

  async getSecrets(connectionId: string): Promise<StoredSecrets | null> {
    const r = check(await this.db.from('bank_connection_secrets').select('*').eq('connection_id', connectionId).maybeSingle()) as Row | null
    return r ? { encryptedAccessToken: r.encrypted_access_token, encryptedRefreshToken: r.encrypted_refresh_token, tokenExpiresAt: r.token_expires_at } : null
  }

  async saveSecrets(connectionId: string, s: StoredSecrets) {
    check(
      await this.db.from('bank_connection_secrets').upsert(
        {
          connection_id: connectionId,
          encrypted_access_token: s.encryptedAccessToken,
          encrypted_refresh_token: s.encryptedRefreshToken,
          token_expires_at: s.tokenExpiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'connection_id' },
      ),
    )
  }

  async deleteSecrets(connectionId: string) {
    check(await this.db.from('bank_connection_secrets').delete().eq('connection_id', connectionId))
  }

  async listAccounts(userId: string): Promise<Account[]> {
    const rows = check(await this.db.from('bank_accounts').select('*').eq('user_id', userId)) as Row[]
    return rows.map(m.toAccount)
  }

  async upsertAccounts(userId: string, items: { account: Account; providerAccountId: string | null }[]) {
    if (!items.length) return
    check(
      await this.db.from('bank_accounts').upsert(
        items.map(({ account, providerAccountId }) => ({ ...m.fromAccount(account, userId), provider_account_id: providerAccountId })),
        { onConflict: 'id' },
      ),
    )
  }

  async getProviderAccountIds(connectionId: string) {
    const rows = check(await this.db.from('bank_accounts').select('id, provider_account_id').eq('connection_id', connectionId)) as Row[]
    return new Map(rows.filter((r) => r.provider_account_id).map((r) => [r.provider_account_id as string, r.id as string]))
  }

  async loadTransactions(userId: string, since: string): Promise<Transaction[]> {
    const out: Transaction[] = []
    for (let from = 0; ; from += 1000) {
      const page = check(
        await this.db.from('transactions').select('*').eq('user_id', userId).gte('booked_at', since).order('booked_at').range(from, from + 999),
      ) as Row[]
      out.push(...page.map((r) => m.toTransaction(r)))
      if (page.length < 1000) break
    }
    return out
  }

  async saveTransactions(userId: string, upserts: Transaction[], deleteIds: string[]) {
    for (let i = 0; i < upserts.length; i += 500) {
      check(await this.db.from('transactions').upsert(upserts.slice(i, i + 500).map((t) => m.fromTransaction(t, userId)), { onConflict: 'id' }))
    }
    for (let i = 0; i < deleteIds.length; i += 200) {
      check(await this.db.from('transactions').delete().eq('user_id', userId).in('id', deleteIds.slice(i, i + 200)))
    }
  }

  async getRules(userId: string) {
    const rows = check(await this.db.from('merchant_rules').select('*').eq('user_id', userId)) as Row[]
    return rows.map(m.toRule)
  }

  async getReviewThreshold(userId: string) {
    const r = check(await this.db.from('user_settings').select('review_threshold').eq('user_id', userId).maybeSingle()) as Row | null
    return r ? Number(r.review_threshold) : 0.6
  }

  async getSyncPreferences(userId: string) {
    const r = check(await this.db.from('user_settings').select('auto_sync, sync_interval_hours').eq('user_id', userId).maybeSingle()) as Row | null
    return r ? { autoSync: r.auto_sync as boolean, intervalHours: Number(r.sync_interval_hours) } : { autoSync: true, intervalHours: 6 }
  }

  async latestSyncRun(connectionId: string) {
    const r = check(
      await this.db.from('sync_runs').select('started_at, status').eq('connection_id', connectionId).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    ) as Row | null
    return r ? { startedAt: r.started_at as string, status: r.status as 'running' | 'success' | 'error' } : null
  }

  async startSyncRun(userId: string, connectionId: string, trigger: SyncTrigger) {
    const r = check(
      await this.db.from('sync_runs').insert({ user_id: userId, connection_id: connectionId, trigger_source: trigger, status: 'running' }).select('id').single(),
    ) as Row
    return r.id as string
  }

  async finishSyncRun(runId: string, result: SyncRunResult) {
    check(
      await this.db
        .from('sync_runs')
        .update({ status: result.status, finished_at: new Date().toISOString(), inserted: result.inserted, updated: result.updated, error: result.error?.slice(0, 500) ?? null })
        .eq('id', runId),
    )
  }
}
