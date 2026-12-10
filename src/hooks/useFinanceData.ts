import { useFinance } from '@/store/financeStore'
import { detectSubscriptions } from '@/domain/subscriptions'
import { derived, hourKey } from '@/lib/derived'
import { categoryLookup } from '@/domain/finance'
import type { Account, Subscription } from '@/domain/types'

/** Detected + user-adjusted subscriptions (memoised on the underlying data). */
export function useSubscriptions(): Subscription[] {
  const transactions = useFinance((s) => s.transactions)
  const overrides = useFinance((s) => s.subscriptionOverrides)
  return derived([transactions, overrides], `subscriptions:${hourKey()}`, () => detectSubscriptions(transactions, overrides))
}

export function useCategoryLookup() {
  const categories = useFinance((s) => s.categories)
  return derived([categories], 'lookup', () => categoryLookup(categories))
}

export function useAccountLookup() {
  const accounts = useFinance((s) => s.accounts)
  return derived([accounts], 'lookup', () => {
    const map = new Map(accounts.map((a) => [a.id, a]))
    return (id: string): Account | undefined => map.get(id)
  })
}

/** Transactions that belong to accounts that still exist, newest first. */
export function useSortedTransactions() {
  const transactions = useFinance((s) => s.transactions)
  // bookedAt is always an ISO date in UTC, so plain text comparison puts them in time order.
  return derived([transactions], 'newest-first', () => [...transactions].sort((a, b) => (a.bookedAt < b.bookedAt ? 1 : a.bookedAt > b.bookedAt ? -1 : 0)))
}
