import { useMemo } from 'react'
import { useFinance } from '@/store/financeStore'
import { detectSubscriptions } from '@/domain/subscriptions'
import { categoryLookup } from '@/domain/finance'
import type { Account, Subscription } from '@/domain/types'

/** Detected + user-adjusted subscriptions (memoised on the underlying data). */
export function useSubscriptions(): Subscription[] {
  const transactions = useFinance((s) => s.transactions)
  const overrides = useFinance((s) => s.subscriptionOverrides)
  return useMemo(() => detectSubscriptions(transactions, overrides), [transactions, overrides])
}

export function useCategoryLookup() {
  const categories = useFinance((s) => s.categories)
  return useMemo(() => categoryLookup(categories), [categories])
}

export function useAccountLookup() {
  const accounts = useFinance((s) => s.accounts)
  return useMemo(() => {
    const map = new Map(accounts.map((a) => [a.id, a]))
    return (id: string): Account | undefined => map.get(id)
  }, [accounts])
}

/** Transactions that belong to accounts that still exist, newest first. */
export function useSortedTransactions() {
  const transactions = useFinance((s) => s.transactions)
  return useMemo(() => [...transactions].sort((a, b) => b.bookedAt.localeCompare(a.bookedAt)), [transactions])
}
