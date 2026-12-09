import { addDays, addMonths, differenceInCalendarDays } from 'date-fns'
import type { Subscription, SubscriptionFrequency, SubscriptionOverride, Transaction } from './types'
import { merchantKey } from './categorize'

/**
 * Recurring-payment detection.
 *
 * Groups outgoing expenses by normalised merchant, then looks for a regular
 * interval (weekly / monthly / quarterly / yearly) with consistent amounts.
 * The next payment date is ALWAYS reported as an estimate.
 */

const FREQUENCIES: { frequency: SubscriptionFrequency; days: number; tolerance: number }[] = [
  { frequency: 'weekly', days: 7, tolerance: 1 },
  { frequency: 'monthly', days: 30.44, tolerance: 4 },
  { frequency: 'quarterly', days: 91.3, tolerance: 8 },
  { frequency: 'yearly', days: 365.25, tolerance: 12 },
]

export const MONTHLY_FACTOR: Record<SubscriptionFrequency, number> = {
  weekly: 52 / 12,
  monthly: 1,
  quarterly: 1 / 3,
  yearly: 1 / 12,
}

export function monthlyCost(sub: Pick<Subscription, 'amountMinor' | 'frequency'>) {
  return Math.round(sub.amountMinor * MONTHLY_FACTOR[sub.frequency])
}

export function annualCost(sub: Pick<Subscription, 'amountMinor' | 'frequency'>) {
  return Math.round(sub.amountMinor * MONTHLY_FACTOR[sub.frequency] * 12)
}

function median(values: number[]) {
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

// Categories where regular payments are normal but aren't "subscriptions" (e.g. weekly groceries).
const NON_SUBSCRIPTION_CATEGORIES = new Set(['groceries', 'eating_out', 'takeaways', 'fuel', 'transport'])

export function detectSubscriptions(
  transactions: Transaction[],
  overrides: SubscriptionOverride[],
  now = new Date(),
): Subscription[] {
  const groups = new Map<string, Transaction[]>()
  for (const tx of transactions) {
    if (tx.kind !== 'expense' || tx.excluded || tx.status === 'pending') continue
    const key = merchantKey(tx.merchantName)
    if (!key) continue
    const list = groups.get(key) ?? []
    list.push(tx)
    groups.set(key, list)
  }

  const overrideMap = new Map(overrides.map((o) => [o.merchantKey, o]))
  const subs: Subscription[] = []

  for (const [key, txs] of groups) {
    if (txs.length < 2) continue
    txs.sort((a, b) => a.bookedAt.localeCompare(b.bookedAt))

    const amounts = txs.map((t) => -t.baseAmountMinor)
    const typical = median(amounts)
    // Amount consistency: share of payments within 10% (or £1) of the median.
    const consistent = amounts.filter((a) => Math.abs(a - typical) <= Math.max(100, typical * 0.1)).length / amounts.length

    const intervals: number[] = []
    for (let i = 1; i < txs.length; i++) {
      intervals.push(differenceInCalendarDays(new Date(txs[i].bookedAt), new Date(txs[i - 1].bookedAt)))
    }
    const medInterval = median(intervals)
    const freq = FREQUENCIES.find((f) => Math.abs(medInterval - f.days) <= f.tolerance)
    if (!freq) continue
    const regular = intervals.filter((d) => Math.abs(d - freq.days) <= freq.tolerance * 1.5).length / intervals.length

    const minOccurrences = freq.frequency === 'yearly' ? 2 : freq.frequency === 'quarterly' ? 2 : 3
    const override = overrideMap.get(key)
    const category = txs[txs.length - 1].categoryId
    if (!override) {
      if (txs.length < minOccurrences) continue
      if (NON_SUBSCRIPTION_CATEGORIES.has(category) && freq.frequency === 'weekly') continue
      if (consistent < 0.6 || regular < 0.6) continue
    }

    const last = txs[txs.length - 1]
    const lastDate = new Date(last.bookedAt)
    // Stale: no payment for more than 2 intervals → probably cancelled.
    if (!override && differenceInCalendarDays(now, lastDate) > freq.days * 2 + freq.tolerance) continue

    const confidence = Math.min(0.99, 0.4 * consistent + 0.4 * regular + Math.min(0.2, txs.length * 0.03))
    const frequency = override?.frequency ?? freq.frequency
    // Calendar-aware step: monthly bills tend to land on the same day of the month.
    const step = (d: Date) =>
      frequency === 'weekly' ? addDays(d, 7) : addMonths(d, frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12)
    let next = step(lastDate)
    while (next < now) next = step(next)

    subs.push({
      merchantKey: key,
      name: override?.name ?? last.merchantName,
      categoryId: category,
      amountMinor: override?.amountMinor ?? Math.round(typical),
      frequency,
      lastPaymentAt: last.bookedAt,
      nextExpectedAt: next.toISOString(),
      occurrences: txs.length,
      confidence,
      status: override?.status ?? 'detected',
      accountId: last.accountId,
      transactionIds: txs.map((t) => t.id),
    })
  }
  return subs.sort((a, b) => monthlyCost(b) - monthlyCost(a))
}
