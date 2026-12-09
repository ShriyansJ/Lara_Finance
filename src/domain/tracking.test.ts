import { describe, expect, it } from 'vitest'
import type { Account, Transaction } from './types'
import { applyBalanceTracking, parseTracking, suggestTrackingSources, trackedBalance } from './tracking'
import { categorise } from './categorize'

const acc = (p: Partial<Account>): Account => ({
  id: 'x',
  connectionId: null,
  bank: 'revolut',
  name: 'Account',
  type: 'current',
  currency: 'GBP',
  balanceMinor: 0,
  mask: null,
  includeInTotals: true,
  lastSyncedAt: null,
  ...p,
})

let n = 0
const tx = (accountId: string, merchantName: string, amountMinor: number, bookedAt: string, kind: Transaction['kind'] = 'transfer'): Transaction => ({
  id: `t${++n}`,
  accountId,
  providerTxId: `p${n}`,
  status: 'booked',
  bookedAt,
  amountMinor,
  currency: 'GBP',
  baseAmountMinor: amountMinor,
  merchantName,
  description: merchantName,
  categoryId: 'transfers',
  categorySource: 'keyword',
  confidence: 0.75,
  needsReview: false,
  kind,
  excluded: false,
  personal: true,
  notes: '',
  isManual: false,
  transferPairId: null,
  importBatchId: null,
  createdAt: '',
  updatedAt: '',
})

const current = acc({ id: 'cur', connectionId: 'conn-1', name: 'Revolut GBP' })
const joint = acc({ id: 'joint', connectionId: 'conn-1', name: 'Joint' })
const txs = [
  tx('cur', 'To Savings', -5000, '2026-11-01T10:00:00Z'), // before anchor: already in the balance
  tx('cur', 'To Savings', -2500, '2026-12-01T10:00:00Z'),
  tx('cur', 'From Savings', 1000, '2026-12-03T10:00:00Z'),
  tx('cur', 'To Instant Access Savings', -300, '2026-12-04T10:00:00Z'),
  tx('cur', 'Tesco', -1299, '2026-12-04T11:00:00Z', 'expense'),
  tx('joint', 'To Savings', -9999, '2026-12-05T10:00:00Z'), // other account: ignored
]
const tracking = { sourceAccountId: 'cur', labels: ['to savings', 'from savings', 'to instant access savings'], anchorMinor: 100000, anchorAt: '2026-11-15T00:00:00Z' }

describe('balance tracking for accounts the bank does not share', () => {
  it('adds money moved in and subtracts money moved out after the anchor', () => {
    expect(trackedBalance(tracking, txs)).toEqual({ balanceMinor: 100000 + 2500 - 1000 + 300, lastMovementAt: '2026-12-04T10:00:00Z' })
  })

  it('only follows the chosen labels on the chosen account', () => {
    expect(trackedBalance({ ...tracking, labels: ['to savings'] }, txs).balanceMinor).toBe(102500)
  })

  it('updates tracked accounts and keeps the array identity when nothing changes', () => {
    const savings = acc({ id: 'sav', type: 'savings', balanceMinor: 100000, tracking })
    const accounts = [current, joint, savings]
    const next = applyBalanceTracking(accounts, txs)
    expect(next).not.toBe(accounts)
    expect(next[0]).toBe(current)
    expect(next[2]).toMatchObject({ balanceMinor: 101800, balanceUpdatedAt: '2026-12-04T10:00:00Z' })
    expect(applyBalanceTracking(next, txs)).toBe(next)
    const plain = [current, joint]
    expect(applyBalanceTracking(plain, txs)).toBe(plain)
  })

  it('suggests the connected account with the most savings transfers, with its labels', () => {
    const s = suggestTrackingSources({ bank: 'revolut', currency: 'GBP' }, [current, joint, acc({ id: 'monzo', bank: 'monzo', connectionId: 'c2' })], txs)
    expect(s.map((x) => x.account.id)).toEqual(['cur', 'joint'])
    expect(s[0].labels.map((l) => [l.label, l.count])).toEqual([
      ['to savings', 2],
      ['from savings', 1],
      ['to instant access savings', 1],
    ])
    expect(suggestTrackingSources({ bank: 'revolut', currency: 'USD' }, [current], txs)).toEqual([])
  })

  it('drops malformed tracking data from storage', () => {
    expect(parseTracking(tracking)).toEqual(tracking)
    expect(parseTracking(null)).toBeNull()
    expect(parseTracking({ ...tracking, labels: [] })).toBeNull()
    expect(parseTracking({ ...tracking, anchorMinor: 1.5 })).toBeNull()
    expect(parseTracking({ ...tracking, anchorAt: 'soon' })).toBeNull()
  })
})

describe('saving-pot features count as transfers, not spending', () => {
  it.each(['1p Saving Challenge', 'To Savings', 'From Instant Access Savings', 'Round ups', 'Save the change'])('%s', (merchantName) => {
    expect(categorise({ merchantName, description: merchantName, amountMinor: -1 }, []).kind).toBe('transfer')
  })
})
