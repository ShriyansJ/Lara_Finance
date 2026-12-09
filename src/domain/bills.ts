import { addDays, addMonths, endOfDay, format, startOfDay } from 'date-fns'
import type { Subscription, SubscriptionFrequency, Transaction } from './types'

/**
 * Upcoming bills, built from the regular payments Lara has spotted
 * (see subscriptions.ts). Dates and amounts are ALWAYS estimates based on
 * your past payments — banks don't tell Lara about future payments.
 */

export interface BillOccurrence {
  /** Unique per bill + day. */
  key: string
  /** Local calendar day, yyyy-MM-dd. */
  day: string
  name: string
  merchantKey: string
  categoryId: string
  accountId: string
  frequency: SubscriptionFrequency
  /** Positive, base-currency minor units. */
  amountMinor: number
  /** 'upcoming' = expected (estimate); 'paid' = a real payment already made. */
  state: 'upcoming' | 'paid'
  /** You confirmed this recurring payment on the Subscriptions page. */
  confirmed: boolean
  /** For paid bills: the actual transaction. */
  transactionId?: string
}

export const dayKey = (d: Date) => format(d, 'yyyy-MM-dd')

export function nextOccurrence(d: Date, frequency: SubscriptionFrequency): Date {
  return frequency === 'weekly' ? addDays(d, 7) : addMonths(d, frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12)
}

const active = (s: Subscription) => s.status !== 'dismissed'

/** Expected bill payments from `from` to `to` (inclusive, by calendar day), soonest first. */
export function upcomingBills(subs: Subscription[], from: Date, to: Date): BillOccurrence[] {
  const start = startOfDay(from)
  const end = endOfDay(to)
  const out: BillOccurrence[] = []
  for (const s of subs) {
    if (!active(s)) continue
    let d = new Date(s.nextExpectedAt)
    // Weekly bills can land several times in the window; cap the loop defensively.
    for (let i = 0; d <= end && i < 60; i++, d = nextOccurrence(d, s.frequency)) {
      if (d < start) continue
      out.push({
        key: `${s.merchantKey}:${dayKey(d)}`,
        day: dayKey(d),
        name: s.name,
        merchantKey: s.merchantKey,
        categoryId: s.categoryId,
        accountId: s.accountId,
        frequency: s.frequency,
        amountMinor: s.amountMinor,
        state: 'upcoming',
        confirmed: s.status === 'confirmed',
      })
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || b.amountMinor - a.amountMinor)
}

/** Bills already paid between `from` and `to`: the real payments that make up each regular bill. */
export function paidBills(subs: Subscription[], transactions: Transaction[], from: Date, to: Date): BillOccurrence[] {
  const start = startOfDay(from).toISOString()
  const end = endOfDay(to).toISOString()
  const byId = new Map(transactions.map((t) => [t.id, t]))
  const out: BillOccurrence[] = []
  for (const s of subs) {
    if (!active(s)) continue
    for (const id of s.transactionIds) {
      const t = byId.get(id)
      if (!t || t.bookedAt < start || t.bookedAt > end) continue
      out.push({
        key: `${s.merchantKey}:paid:${t.id}`,
        day: dayKey(new Date(t.bookedAt)),
        name: s.name,
        merchantKey: s.merchantKey,
        categoryId: s.categoryId,
        accountId: t.accountId,
        frequency: s.frequency,
        amountMinor: Math.abs(t.baseAmountMinor),
        state: 'paid',
        confirmed: s.status === 'confirmed',
        transactionId: t.id,
      })
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || b.amountMinor - a.amountMinor)
}

/** Everything for a calendar view: paid bills up to today, expected ones from today on. */
export function billsBetween(subs: Subscription[], transactions: Transaction[], from: Date, to: Date, now = new Date()): BillOccurrence[] {
  const today = startOfDay(now)
  const paid = from <= now ? paidBills(subs, transactions, from, to < now ? to : now) : []
  const upcoming = to >= today ? upcomingBills(subs, from > today ? from : today, to) : []
  // A bill already paid today shouldn't also show as "due today".
  const paidToday = new Set(paid.filter((p) => p.day === dayKey(now)).map((p) => p.merchantKey))
  return [...paid, ...upcoming.filter((u) => !(u.day === dayKey(now) && paidToday.has(u.merchantKey)))].sort(
    (a, b) => a.day.localeCompare(b.day) || b.amountMinor - a.amountMinor,
  )
}

export const totalOf = (bills: BillOccurrence[]) => bills.reduce((sum, b) => sum + b.amountMinor, 0)
