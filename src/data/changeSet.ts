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
