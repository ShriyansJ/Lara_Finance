import type { ChangeSet } from './supabaseRepository'
import type { Account, BankConnection, Budget, Category, ImportBatch, MerchantRule, SubscriptionOverride, Transaction, UserSettings } from '@/domain/types'

/**
 * Work out what changed between two versions of the app state.
 *
 * The store only ever updates data immutably (changed items are new objects,
 * untouched items keep their identity), so "changed" is simply "not the same
 * object as before". This is cheap even for thousands of transactions.
 */
export interface SyncableState {
  connections: BankConnection[]
  accounts: Account[]
  categories: Category[]
  rules: MerchantRule[]
  importBatches: ImportBatch[]
  transactions: Transaction[]
  budgets: Budget[]
  subscriptionOverrides: SubscriptionOverride[]
  settings: UserSettings
}

function diff<T>(prev: T[], next: T[], key: (t: T) => string) {
  if (prev === next) return { upserts: [] as T[], deletes: [] as string[] }
  const before = new Map(prev.map((x) => [key(x), x]))
  const after = new Set<string>()
  const upserts: T[] = []
  for (const item of next) {
    const k = key(item)
    after.add(k)
    if (before.get(k) !== item) upserts.push(item)
  }
  const deletes = prev.map(key).filter((k) => !after.has(k))
  return { upserts, deletes }
}

const byId = (x: { id: string }) => x.id

function sameItem(a: object, b: object): boolean {
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = Object.keys(x)
  if (keys.length !== Object.keys(y).length) return false
  return keys.every((k) => x[k] === y[k] || (typeof x[k] === 'object' && typeof y[k] === 'object' && JSON.stringify(x[k]) === JSON.stringify(y[k])))
}

/** Keep the objects we already have for rows that haven't changed, and the whole list if none have. */
function reuse<T extends object>(prev: T[], next: T[], key: (t: T) => string): T[] {
  if (!prev.length) return next.length ? next : prev
  const before = new Map(prev.map((x) => [key(x), x]))
  const out = next.map((item) => {
    const old = before.get(key(item))
    return old && sameItem(old, item) ? old : item
  })
  return out.length === prev.length && out.every((x, i) => x === prev[i]) ? prev : out
}

/**
 * Fresh data from the cloud, but with everything that is the same as what's on
 * screen left as the same objects. A refresh that brings nothing new then
 * changes nothing, so no screen has to be recalculated or redrawn.
 */
export function reuseUnchanged(prev: SyncableState, next: SyncableState): SyncableState {
  return {
    connections: reuse(prev.connections, next.connections, byId),
    accounts: reuse(prev.accounts, next.accounts, byId),
    categories: reuse(prev.categories, next.categories, byId),
    rules: reuse(prev.rules, next.rules, byId),
    importBatches: reuse(prev.importBatches, next.importBatches, byId),
    transactions: reuse(prev.transactions, next.transactions, byId),
    budgets: reuse(prev.budgets, next.budgets, byId),
    subscriptionOverrides: reuse(prev.subscriptionOverrides, next.subscriptionOverrides, (o) => o.merchantKey),
    settings: prev.settings && sameItem(prev.settings, next.settings) ? prev.settings : next.settings,
  }
}

export function computeChanges(prev: SyncableState, next: SyncableState): ChangeSet {
  return {
    connections: diff(prev.connections, next.connections, byId),
    accounts: diff(prev.accounts, next.accounts, byId),
    categories: diff(prev.categories, next.categories, byId),
    rules: diff(prev.rules, next.rules, byId),
    importBatches: diff(prev.importBatches, next.importBatches, byId),
    transactions: diff(prev.transactions, next.transactions, byId),
    budgets: diff(prev.budgets, next.budgets, byId),
    subscriptionOverrides: diff(prev.subscriptionOverrides, next.subscriptionOverrides, (o) => o.merchantKey),
    settings: prev.settings !== next.settings ? next.settings : null,
  }
}
