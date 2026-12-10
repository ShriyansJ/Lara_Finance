/**
 * Supabase repository — loads your data and writes changes.
 *
 * Writes are expressed as a ChangeSet (what was added/changed/removed in each
 * collection). The store computes it automatically, so pages never call the
 * database directly. Every request runs as the signed-in user; Row Level
 * Security in Postgres guarantees it can only touch that user's rows.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  Account,
  BankConnection,
  Budget,
  Category,
  ImportBatch,
  MerchantRule,
  SubscriptionOverride,
  Transaction,
  UserSettings,
} from '@/domain/types'
import * as m from './mappers'

export interface Snapshot {
  settings: UserSettings | null
  connections: BankConnection[]
  accounts: Account[]
  categories: Category[]
  rules: MerchantRule[]
  importBatches: ImportBatch[]
  transactions: Transaction[]
  budgets: Budget[]
  subscriptionOverrides: SubscriptionOverride[]
}

interface CollectionChange<T> {
  upserts: T[]
  deletes: string[]
}

export interface ChangeSet {
  connections: CollectionChange<BankConnection>
  accounts: CollectionChange<Account>
  categories: CollectionChange<Category>
  rules: CollectionChange<MerchantRule>
  importBatches: CollectionChange<ImportBatch>
  transactions: CollectionChange<Transaction>
  budgets: CollectionChange<Budget>
  subscriptionOverrides: CollectionChange<SubscriptionOverride>
  settings: UserSettings | null
}

export function isEmptyChangeSet(c: ChangeSet) {
  return (
    !c.settings &&
    (Object.keys(c) as (keyof ChangeSet)[]).every((k) => k === 'settings' || ((c[k] as CollectionChange<unknown>).upserts.length === 0 && (c[k] as CollectionChange<unknown>).deletes.length === 0))
  )
}

const PAGE = 1000
const CHUNK = 500

function check<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw res.error
  return res.data as T
}

/**
 * Every row of a table. The first page also says how many rows there are, so the
 * rest are fetched at the same time instead of one after another.
 * `tieBreak` is a unique column: without it, rows sharing the same `order` value
 * could be repeated or missed where one page ends and the next begins.
 */
async function selectAll(db: SupabaseClient, table: string, order: string, ascending = false, tieBreak?: string) {
  const page = (from: number, count?: 'exact') => {
    const q = db.from(table).select('*', { count }).order(order, { ascending })
    return (tieBreak ? q.order(tieBreak) : q).range(from, from + PAGE - 1)
  }
  const first = await page(0, 'exact')
  const rows: Record<string, unknown>[] = check(first)
  if (rows.length < PAGE) return rows
  const total = first.count
  if (total === null) {
    for (let from = PAGE; ; from += PAGE) {
      const next = check(await page(from)) as Record<string, unknown>[]
      rows.push(...next)
      if (next.length < PAGE) return rows
    }
  }
  const starts: number[] = []
  for (let from = PAGE; from < total; from += PAGE) starts.push(from)
  const rest = await Promise.all(starts.map(async (from) => check(await page(from)) as Record<string, unknown>[]))
  return rows.concat(...rest)
}

function chunks<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export async function loadSnapshot(db: SupabaseClient): Promise<Snapshot> {
  const [settings, connections, accounts, categories, rules, batches, budgets, subs, notes, transactions] = await Promise.all([
    db.from('user_settings').select('*').maybeSingle().then(check),
    selectAll(db, 'bank_connections', 'created_at', true),
    selectAll(db, 'bank_accounts', 'created_at', true),
    selectAll(db, 'categories', 'created_at', true),
    selectAll(db, 'merchant_rules', 'created_at', true),
    selectAll(db, 'import_batches', 'created_at', false),
    selectAll(db, 'budgets', 'created_at', true),
    selectAll(db, 'subscriptions', 'created_at', true),
    selectAll(db, 'transaction_notes', 'transaction_id', true),
    selectAll(db, 'transactions', 'booked_at', false, 'id'),
  ])
  const noteMap = new Map(notes.map((n) => [n.transaction_id as string, n.body as string]))
  return {
    settings: settings ? m.toSettings(settings) : null,
    connections: connections.map(m.toConnection),
    accounts: accounts.map(m.toAccount),
    categories: categories.map(m.toCategory),
    rules: rules.map(m.toRule),
    importBatches: batches.map(m.toImportBatch),
    budgets: budgets.map(m.toBudget),
    subscriptionOverrides: subs.map(m.toOverride),
    transactions: transactions.map((t) => m.toTransaction(t, noteMap.get(t.id as string))),
  }
}

async function upsert(db: SupabaseClient, table: string, rows: Record<string, unknown>[], onConflict: string) {
  for (const chunk of chunks(rows)) check(await db.from(table).upsert(chunk, { onConflict }))
}

async function remove(db: SupabaseClient, table: string, column: string, values: string[]) {
  for (const chunk of chunks(values, 200)) check(await db.from(table).delete().in(column, chunk))
}

/**
 * Apply a change set in dependency order: parents are written before children,
 * and deletions run children-first, so foreign keys are always satisfied.
 */
export async function applyChanges(db: SupabaseClient, userId: string, c: ChangeSet): Promise<void> {
  if (c.settings) check(await db.from('user_settings').upsert(m.fromSettings(c.settings, userId), { onConflict: 'user_id' }))

  // Bank connections are created/updated by the server only (Phase 3); the app may delete (disconnect) them.
  await upsert(db, 'bank_accounts', c.accounts.upserts.map((a) => m.fromAccount(a, userId)), 'id')
  await upsert(db, 'categories', c.categories.upserts.map((x) => m.fromCategory(x, userId)), 'user_id,id')
  await upsert(db, 'merchant_rules', c.rules.upserts.map((x) => m.fromRule(x, userId)), 'user_id,merchant_key')
  await upsert(db, 'import_batches', c.importBatches.upserts.map((x) => m.fromImportBatch(x, userId)), 'id')
  await upsert(db, 'transactions', c.transactions.upserts.map((x) => m.fromTransaction(x, userId)), 'id')

  // Notes live in their own table.
  const withNotes = c.transactions.upserts.filter((t) => t.notes.trim())
  const withoutNotes = c.transactions.upserts.filter((t) => !t.notes.trim()).map((t) => t.id)
  await upsert(
    db,
    'transaction_notes',
    withNotes.map((t) => ({ transaction_id: t.id, user_id: userId, body: t.notes.slice(0, 2000) })),
    'transaction_id',
  )
  if (withoutNotes.length) await remove(db, 'transaction_notes', 'transaction_id', withoutNotes)

  await upsert(db, 'budgets', c.budgets.upserts.map((x) => m.fromBudget(x, userId)), 'id')
  await upsert(db, 'subscriptions', c.subscriptionOverrides.upserts.map((x) => m.fromOverride(x, userId)), 'user_id,merchant_key')

  // Deletes, children first.
  await remove(db, 'subscriptions', 'merchant_key', c.subscriptionOverrides.deletes)
  await remove(db, 'budgets', 'id', c.budgets.deletes)
  await remove(db, 'transactions', 'id', c.transactions.deletes)
  await remove(db, 'import_batches', 'id', c.importBatches.deletes)
  await remove(db, 'merchant_rules', 'id', c.rules.deletes)
  await remove(db, 'categories', 'id', c.categories.deletes)
  await remove(db, 'bank_accounts', 'id', c.accounts.deletes)
  await remove(db, 'bank_connections', 'id', c.connections.deletes)
}

export async function deleteAllFinancialData(db: SupabaseClient) {
  check(await db.rpc('delete_my_financial_data'))
}
