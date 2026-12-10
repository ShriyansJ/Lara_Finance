import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { computeChanges, reuseUnchanged, type SyncableState } from './changeSet'
import { applyChanges, isEmptyChangeSet } from './supabaseRepository'
import * as m from './mappers'
import { validateBackendConfig } from './backendConfig'
import { importProviderTransactions } from '@/domain/pipeline'
import { generateDemoData } from '@/data/demo/seed'
import { DEFAULT_CATEGORIES } from '@/domain/categories'
import { DEFAULT_SETTINGS } from '@/store/financeStore'

const now = new Date('2026-12-08T12:00:00Z')
const demo = generateDemoData(now)
const { transactions } = importProviderTransactions([], demo.transactions, { rules: [], reviewThreshold: 0.6, now })

const base: SyncableState = {
  connections: [],
  accounts: demo.accounts,
  categories: DEFAULT_CATEGORIES,
  rules: [],
  importBatches: [],
  transactions,
  budgets: [],
  subscriptionOverrides: [],
  settings: DEFAULT_SETTINGS,
}

describe('mappers', () => {
  it('round-trips a transaction through a database row', () => {
    const tx = { ...transactions[0], notes: 'hello' }
    const row = { ...m.fromTransaction(tx, 'user-1'), updated_at: tx.updatedAt }
    expect(m.toTransaction(row, 'hello')).toEqual(tx)
  })
  it('round-trips accounts, settings and budgets', () => {
    const a = { ...demo.accounts[0], connectionId: null, balanceUpdatedAt: null }
    expect(m.toAccount(m.fromAccount(a, 'u'))).toEqual(a)
    expect(m.toSettings(m.fromSettings(DEFAULT_SETTINGS, 'u'))).toEqual(DEFAULT_SETTINGS)
    const b = { id: 'b1', categoryId: 'groceries', period: 'monthly' as const, limitMinor: 40000, createdAt: '2026-01-01T00:00:00.000Z' }
    expect(m.toBudget(m.fromBudget(b, 'u'))).toEqual(b)
  })
})

describe('change detection', () => {
  it('finds nothing when nothing changed', () => {
    expect(isEmptyChangeSet(computeChanges(base, { ...base }))).toBe(true)
  })
  it('re-importing the same statement does not rewrite existing rows', () => {
    const again = importProviderTransactions(transactions, demo.transactions, { rules: [], reviewThreshold: 0.6, now })
    const changes = computeChanges(base, { ...base, transactions: again.transactions })
    expect(changes.transactions.upserts).toHaveLength(0)
    expect(changes.transactions.deletes).toHaveLength(0)
  })
  it('reports only the edited transaction', () => {
    const edited = transactions.map((t, i) => (i === 5 ? { ...t, notes: 'note' } : t))
    const changes = computeChanges(base, { ...base, transactions: edited })
    expect(changes.transactions.upserts.map((t) => t.id)).toEqual([transactions[5].id])
  })
  it('reports deletions and settings changes', () => {
    const changes = computeChanges(base, { ...base, transactions: transactions.slice(1), settings: { ...DEFAULT_SETTINGS, theme: 'light' } })
    expect(changes.transactions.deletes).toEqual([transactions[0].id])
    expect(changes.settings?.theme).toBe('light')
  })
})

describe('applyChanges', () => {
  it('writes parents before children and deletes children first', async () => {
    const calls: string[] = []
    const builder = (table: string) => ({
      upsert: async () => (calls.push(`upsert ${table}`), { data: null, error: null }),
      delete: () => ({ in: async () => (calls.push(`delete ${table}`), { data: null, error: null }) }),
    })
    const db = { from: builder } as unknown as SupabaseClient
    const changes = computeChanges(
      { ...base, accounts: [], transactions: [] },
      {
        ...base,
        accounts: demo.accounts.slice(0, 1),
        importBatches: [{ id: 'b', accountId: demo.accounts[0].id, source: 'monzo_csv', fileName: 'f.csv', rowCount: 1, inserted: 1, duplicates: 0, createdAt: '' }],
        transactions: transactions.slice(0, 2),
      },
    )
    changes.categories.deletes = ['cat_x']
    changes.transactions.deletes = ['old']
    await applyChanges(db, 'u', changes)
    const order = (s: string) => calls.indexOf(s)
    expect(order('upsert bank_accounts')).toBeLessThan(order('upsert import_batches'))
    expect(order('upsert import_batches')).toBeLessThan(order('upsert transactions'))
    expect(order('delete transactions')).toBeLessThan(order('delete categories'))
  })
  it('surfaces database errors', async () => {
    const db = {
      from: () => ({ upsert: async () => ({ data: null, error: { message: 'boom' } }), delete: () => ({ in: async () => ({ error: null }) }) }),
    } as unknown as SupabaseClient
    const changes = computeChanges({ ...base, budgets: [] }, { ...base, budgets: [{ id: 'x', categoryId: 'groceries', period: 'monthly', limitMinor: 1, createdAt: '' }] })
    await expect(applyChanges(db, 'u', changes)).rejects.toMatchObject({ message: 'boom' })
  })
})

describe('backend config validation', () => {
  const anonJwt = `x.${btoa(JSON.stringify({ role: 'anon' }))}.y`
  const serviceJwt = `x.${btoa(JSON.stringify({ role: 'service_role' }))}.y`
  it('accepts a project URL with a publishable or anon key', () => {
    expect(validateBackendConfig('https://abcd.supabase.co', 'sb_publishable_123')).toBeNull()
    expect(validateBackendConfig('https://abcd.supabase.co', anonJwt)).toBeNull()
  })
  it('refuses secret keys and non-https URLs', () => {
    expect(validateBackendConfig('https://abcd.supabase.co', 'sb_secret_123')).toMatch(/SECRET/)
    expect(validateBackendConfig('https://abcd.supabase.co', serviceJwt)).toMatch(/service_role/)
    expect(validateBackendConfig('http://abcd.supabase.co', 'sb_publishable_1')).toMatch(/https/)
    expect(validateBackendConfig('https://evil.example.com', 'sb_publishable_1')).toMatch(/supabase\.co/)
  })
})

describe('reuseUnchanged (refreshing from the cloud)', () => {
  const copy = (s: SyncableState): SyncableState => structuredClone(s)

  it('keeps the very same lists when nothing changed, so nothing is redrawn', () => {
    const merged = reuseUnchanged(base, copy(base))
    for (const k of Object.keys(base) as (keyof SyncableState)[]) expect(merged[k]).toBe(base[k])
  })

  it('replaces only the rows that changed', () => {
    const fresh = copy(base)
    fresh.transactions[3] = { ...fresh.transactions[3], amountMinor: -1 }
    const merged = reuseUnchanged(base, fresh)
    expect(merged.transactions).not.toBe(base.transactions)
    expect(merged.transactions[3].amountMinor).toBe(-1)
    expect(merged.transactions[4]).toBe(base.transactions[4])
    expect(merged.accounts).toBe(base.accounts)
  })

  it('follows the cloud for added, removed and reordered rows', () => {
    const fresh = copy(base)
    const [first, second, ...rest] = fresh.transactions
    fresh.transactions = [second, first, ...rest.slice(1), { ...first, id: 'new' }]
    const merged = reuseUnchanged(base, fresh)
    expect(merged.transactions.map((t) => t.id)).toEqual(fresh.transactions.map((t) => t.id))
    expect(merged.transactions[0]).toBe(base.transactions[1])
  })

  it('notices a change inside balance tracking', () => {
    const tracking = { sourceAccountId: 'a', labels: ['to savings'], anchorMinor: 100, anchorAt: '2026-12-01T00:00:00.000Z' }
    const prev = { ...base, accounts: [{ ...base.accounts[0], tracking }] }
    const same = reuseUnchanged(prev, copy(prev))
    expect(same.accounts).toBe(prev.accounts)
    const moved = reuseUnchanged(prev, { ...copy(prev), accounts: [{ ...base.accounts[0], tracking: { ...tracking, anchorMinor: 200 } }] })
    expect(moved.accounts[0].tracking?.anchorMinor).toBe(200)
  })
})
