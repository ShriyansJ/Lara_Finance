import { describe, expect, it } from 'vitest'
import { pendingOutlook } from './finance'
import type { Account, BankId, Transaction } from './types'

const acc = (id: string, bank: BankId, balanceMinor: number, over: Partial<Account> = {}): Account => ({
  id,
  connectionId: 'c',
  bank,
  name: id,
  type: 'current',
  currency: 'GBP',
  balanceMinor,
  mask: null,
  includeInTotals: true,
  lastSyncedAt: null,
  ...over,
})
let n = 0
const tx = (accountId: string, amountMinor: number, over: Partial<Transaction> = {}): Transaction => ({
  id: `t${n++}`,
  accountId,
  providerTxId: null,
  status: 'pending',
  bookedAt: '2026-12-10T10:00:00Z',
  amountMinor,
  currency: 'GBP',
  baseAmountMinor: amountMinor,
  merchantName: 'Tesco',
  description: '',
  categoryId: 'groceries',
  categorySource: 'user',
  confidence: 1,
  needsReview: false,
  kind: amountMinor < 0 ? 'expense' : 'income',
  excluded: false,
  personal: true,
  notes: '',
  isManual: false,
  transferPairId: null,
  importBatchId: null,
  createdAt: '2026-12-10T10:00:00Z',
  updatedAt: '2026-12-10T10:00:00Z',
  ...over,
})

describe('balance after pending', () => {
  it('applies pending money out and in, ignoring completed transactions', () => {
    const r = pendingOutlook([acc('s', 'santander', 100_00)], [tx('s', -20_00), tx('s', 5_00), tx('s', -50_00, { status: 'booked' })])
    expect(r).toEqual({ count: 2, afterMinor: 85_00, toComeMinor: -15_00, alreadyAppliedMinor: 0 })
  })
  it('does not subtract Monzo pending payments twice', () => {
    const r = pendingOutlook([acc('m', 'monzo', 100_00), acc('r', 'revolut', 50_00)], [tx('m', -20_00), tx('r', -10_00)])
    expect(r).toEqual({ count: 2, afterMinor: 140_00, toComeMinor: -10_00, alreadyAppliedMinor: -20_00 })
  })
  it('counts transfers and excluded payments, because the money still moves', () => {
    const r = pendingOutlook([acc('s', 'santander', 100_00)], [tx('s', -10_00, { kind: 'transfer' }), tx('s', -5_00, { excluded: true })])
    expect(r.afterMinor).toBe(85_00)
  })
  it('skips accounts left out of the total and converts currencies', () => {
    const accounts = [acc('e', 'revolut', 100_00, { currency: 'EUR' }), acc('x', 'santander', 999_00, { includeInTotals: false })]
    const r = pendingOutlook(accounts, [tx('e', -10_00, { currency: 'EUR' }), tx('x', -100_00)])
    expect(r).toEqual({ count: 1, afterMinor: 76_50, toComeMinor: -8_50, alreadyAppliedMinor: 0 })
  })
})
