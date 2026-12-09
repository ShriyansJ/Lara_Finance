import { describe, expect, it } from 'vitest'
import type { Subscription, Transaction } from './types'
import { billsBetween, paidBills, totalOf, upcomingBills } from './bills'

const sub = (p: Partial<Subscription>): Subscription => ({
  merchantKey: 'netflix',
  name: 'Netflix',
  categoryId: 'subscriptions',
  amountMinor: 1099,
  frequency: 'monthly',
  lastPaymentAt: '2026-11-15T12:00:00Z',
  nextExpectedAt: '2026-12-15T12:00:00Z',
  occurrences: 4,
  confidence: 0.9,
  status: 'detected',
  accountId: 'acc',
  transactionIds: [],
  ...p,
})

const tx = (id: string, bookedAt: string, amountMinor: number): Transaction => ({
  id,
  accountId: 'acc',
  providerTxId: id,
  status: 'booked',
  bookedAt,
  amountMinor,
  currency: 'GBP',
  baseAmountMinor: amountMinor,
  merchantName: 'x',
  description: 'x',
  categoryId: 'subscriptions',
  categorySource: 'keyword',
  confidence: 0.9,
  needsReview: false,
  kind: 'expense',
  excluded: false,
  personal: true,
  notes: '',
  isManual: false,
  transferPairId: null,
  importBatchId: null,
  createdAt: bookedAt,
  updatedAt: bookedAt,
})

const now = new Date('2026-12-09T10:00:00Z')

describe('upcoming bills', () => {
  it('lists each expected payment in the window, soonest first, and skips dismissed ones', () => {
    const subs = [
      sub({}),
      sub({ merchantKey: 'gym', name: 'Gym', amountMinor: 3500, nextExpectedAt: '2026-12-10T12:00:00Z' }),
      sub({ merchantKey: 'old', name: 'Old app', nextExpectedAt: '2026-12-11T12:00:00Z', status: 'dismissed' }),
      sub({ merchantKey: 'later', name: 'Insurance', frequency: 'yearly', nextExpectedAt: '2027-03-01T12:00:00Z' }),
    ]
    const bills = upcomingBills(subs, now, new Date('2027-01-08T00:00:00Z'))
    expect(bills.map((b) => [b.name, b.day])).toEqual([
      ['Gym', '2026-12-10'],
      ['Netflix', '2026-12-15'],
    ])
    expect(totalOf(bills)).toBe(4599)
  })

  it('repeats weekly and monthly bills inside a longer window', () => {
    const subs = [sub({ merchantKey: 'cleaner', name: 'Cleaner', frequency: 'weekly', nextExpectedAt: '2026-12-11T12:00:00Z' }), sub({})]
    const bills = upcomingBills(subs, now, new Date('2027-01-20T00:00:00Z'))
    expect(bills.filter((b) => b.name === 'Cleaner').map((b) => b.day)).toEqual(['2026-12-11', '2026-12-18', '2026-12-25', '2027-01-01', '2027-01-08', '2027-01-15'])
    expect(bills.filter((b) => b.name === 'Netflix').map((b) => b.day)).toEqual(['2026-12-15', '2027-01-15'])
  })

  it('shows real payments as paid, and never also as "due" on the same day', () => {
    const t1 = tx('t1', '2026-12-01T12:00:00Z', -1099)
    const t2 = tx('t2', '2026-12-09T09:00:00Z', -3500)
    const subs = [
      sub({ transactionIds: ['t1'] }),
      // Paid this morning, but the estimate also says "today".
      sub({ merchantKey: 'gym', name: 'Gym', amountMinor: 3500, nextExpectedAt: '2026-12-09T12:00:00Z', transactionIds: ['t2'] }),
    ]
    expect(paidBills(subs, [t1, t2], new Date('2026-12-01T00:00:00Z'), now).map((b) => [b.name, b.state])).toEqual([
      ['Netflix', 'paid'],
      ['Gym', 'paid'],
    ])
    const month = billsBetween(subs, [t1, t2], new Date('2026-12-01T00:00:00Z'), new Date('2026-12-31T00:00:00Z'), now)
    expect(month.map((b) => [b.name, b.day, b.state])).toEqual([
      ['Netflix', '2026-12-01', 'paid'],
      ['Gym', '2026-12-09', 'paid'],
      ['Netflix', '2026-12-15', 'upcoming'],
    ])
  })
})
