import { describe, expect, it } from 'vitest'
import { formatMoney, minorToDecimalString, parseMoneyInput } from '@/lib/money'
import { toBaseMinor } from '@/lib/fx'
import { categorise, merchantKey } from './categorize'
import { importProviderTransactions, type ProviderTransaction } from './pipeline'
import { budgetProgress, totals } from './finance'
import { detectSubscriptions } from './subscriptions'
import { generateDemoData } from '@/data/demo/seed'

const opts = { rules: [], reviewThreshold: 0.6, now: new Date('2026-12-08T12:00:00Z') }
const p = (over: Partial<ProviderTransaction>): ProviderTransaction => ({
  accountId: 'a1',
  providerTxId: 'p1',
  status: 'booked',
  bookedAt: '2026-12-01T10:00:00Z',
  amountMinor: -1000,
  currency: 'GBP',
  merchantName: 'Tesco',
  description: 'TESCO STORES',
  ...over,
})

describe('money', () => {
  it('parses decimal input without floating point errors', () => {
    expect(parseMoneyInput('0.1')).toBe(10)
    expect(parseMoneyInput('£1,234.56')).toBe(123456)
    expect(parseMoneyInput('19.99')).toBe(1999)
    expect(parseMoneyInput('1.234')).toBeNull()
    expect(parseMoneyInput('abc')).toBeNull()
  })
  it('formats GBP', () => {
    expect(formatMoney(123456)).toBe('£1,234.56')
    expect(formatMoney(-500)).toBe('-£5.00')
    expect(minorToDecimalString(-5)).toBe('-0.05')
  })
  it('converts EUR to GBP in integer minor units', () => {
    expect(toBaseMinor(10000, 'EUR')).toBe(8500)
    expect(Number.isInteger(toBaseMinor(333, 'EUR'))).toBe(true)
  })
})

describe('categorisation', () => {
  it('normalises merchant names', () => {
    expect(merchantKey('SQ *Riverside Market 22')).toBe('riverside market')
    expect(merchantKey("Sainsbury's S/MKT")).toBe('sainsburys s mkt')
  })
  it('uses the built-in merchant directory', () => {
    expect(categorise({ merchantName: 'Uber Eats', description: '', amountMinor: -2000 }, []).categoryId).toBe('takeaways')
    expect(categorise({ merchantName: 'Uber', description: '', amountMinor: -2000 }, []).categoryId).toBe('transport')
    expect(categorise({ merchantName: 'Steam', description: '', amountMinor: -2000 }, []).categoryId).toBe('gaming')
  })
  it('user rules take precedence', () => {
    const r = categorise({ merchantName: 'Tesco', description: '', amountMinor: -2000 }, [
      { id: 'r', merchantKey: 'tesco', merchantLabel: 'Tesco', categoryId: 'shopping', createdAt: '' },
    ])
    expect(r).toMatchObject({ categoryId: 'shopping', source: 'merchant_rule', confidence: 1 })
  })
  it('does not treat every incoming payment as income', () => {
    expect(categorise({ merchantName: 'ASOS', description: 'ASOS REFUND', amountMinor: 5999 }, []).kind).toBe('refund')
    expect(categorise({ merchantName: 'Amazon', description: 'AMAZON', amountMinor: 1000 }, []).kind).toBe('refund')
    const unknown = categorise({ merchantName: 'J Patel', description: 'payment', amountMinor: 2000 }, [])
    expect(unknown.kind).toBe('income')
    expect(unknown.confidence).toBeLessThan(0.6)
  })
})

describe('import pipeline', () => {
  it('does not duplicate on re-import', () => {
    const first = importProviderTransactions([], [p({})], opts)
    const second = importProviderTransactions(first.transactions, [p({})], opts)
    expect(second.transactions).toHaveLength(1)
    expect(second.unchanged).toBe(1)
  })
  it('promotes a pending transaction to booked (same id)', () => {
    const first = importProviderTransactions([], [p({ status: 'pending' })], opts)
    const second = importProviderTransactions(first.transactions, [p({ status: 'booked' })], opts)
    expect(second.transactions).toHaveLength(1)
    expect(second.transactions[0].status).toBe('booked')
    expect(second.updated).toBe(1)
  })
  it('promotes a pending transaction when the provider issues a new id on settlement', () => {
    const first = importProviderTransactions([], [p({ status: 'pending', providerTxId: 'pend-1', amountMinor: -1000 })], opts)
    const second = importProviderTransactions(first.transactions, [p({ status: 'booked', providerTxId: 'settled-9', amountMinor: -1150 })], opts)
    expect(second.transactions).toHaveLength(1)
    expect(second.transactions[0]).toMatchObject({ status: 'booked', amountMinor: -1150, providerTxId: 'settled-9' })
  })
  it('keeps the user category when the bank updates a transaction', () => {
    const first = importProviderTransactions([], [p({ status: 'pending' })], opts)
    const edited = first.transactions.map((t) => ({ ...t, categoryId: 'shopping', categorySource: 'user' as const }))
    const second = importProviderTransactions(edited, [p({ status: 'booked' })], opts)
    expect(second.transactions[0].categoryId).toBe('shopping')
  })
  it('detects transfers between own accounts and excludes them from totals', () => {
    const res = importProviderTransactions(
      [],
      [
        p({ accountId: 'a1', providerTxId: 'x1', amountMinor: -50000, merchantName: 'Transfer to Monzo', description: 'FASTER PAYMENT' }),
        p({ accountId: 'a2', providerTxId: 'x2', amountMinor: 50000, merchantName: 'Santander', description: 'Faster payment received' }),
      ],
      opts,
    )
    expect(res.transactions.every((t) => t.kind === 'transfer')).toBe(true)
    const t = totals(res.transactions)
    expect(t.income).toBe(0)
    expect(t.spending).toBe(0)
  })
  it('refunds reduce spending', () => {
    const res = importProviderTransactions(
      [],
      [
        p({ providerTxId: 'b1', merchantName: 'ASOS', description: 'ASOS.COM', amountMinor: -5999 }),
        p({ providerTxId: 'b2', merchantName: 'ASOS', description: 'ASOS REFUND', amountMinor: 2000 }),
      ],
      opts,
    )
    expect(totals(res.transactions)).toMatchObject({ spending: 3999, income: 0 })
  })
})

describe('budgets and subscriptions on demo data', () => {
  const now = new Date('2026-12-08T12:00:00Z')
  const demo = generateDemoData(now)
  const { transactions } = importProviderTransactions([], demo.transactions, { ...opts, now })

  it('demo data re-sync is idempotent', () => {
    const again = importProviderTransactions(transactions, generateDemoData(now).transactions, { ...opts, now })
    expect(again.inserted).toBe(0)
    expect(again.transactions).toHaveLength(transactions.length)
  })
  it('salary is income and internal transfers are not', () => {
    const salary = transactions.filter((t) => t.merchantName.startsWith('Northwind'))
    expect(salary.length).toBeGreaterThan(10)
    expect(salary.every((t) => t.kind === 'income' && t.categoryId === 'salary')).toBe(true)
    const toMonzo = transactions.filter((t) => t.merchantName === 'Transfer to Monzo')
    expect(toMonzo.every((t) => t.kind === 'transfer' && t.transferPairId)).toBe(true)
  })
  it('detects the main subscriptions and ignores cancelled ones', () => {
    const subs = detectSubscriptions(transactions, [], now)
    const names = subs.map((s) => s.name)
    for (const n of ['Spotify', 'Netflix', 'Amazon Prime', 'PureGym']) expect(names).toContain(n)
    expect(names).not.toContain('Disney+')
    expect(names).not.toContain('Tesco')
  })
  it('computes budget progress', () => {
    const b = budgetProgress({ id: 'b', categoryId: 'eating_out', period: 'monthly', limitMinor: 10000, createdAt: '' }, transactions, now, 80)
    expect(b.spent).toBeGreaterThan(0)
    expect(b.remaining).toBe(10000 - b.spent)
  })
})

describe('csv', async () => {
  const { csvCell } = await import('@/lib/csv')
  it('keeps numbers numeric and neutralises formulas', () => {
    expect(csvCell('-12.50')).toBe('-12.50')
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell('a,b')).toBe('"a,b"')
  })
})

describe('bank feed after statement import', () => {
  it('adopts transactions already imported from a statement instead of duplicating them', () => {
    const csv = importProviderTransactions(
      [],
      [p({ providerTxId: 'csv:abc:1', merchantName: 'Tesco', amountMinor: -1234, bookedAt: '2026-11-03T12:00:00Z' })],
      { ...opts, importBatchId: 'batch-1', dropStalePending: false },
    )
    const bank = importProviderTransactions(
      csv.transactions,
      [p({ providerTxId: 'tl:xyz', merchantName: 'TESCO STORES 3211', amountMinor: -1234, bookedAt: '2026-11-04T00:00:00Z' })],
      opts,
    )
    expect(bank.transactions).toHaveLength(1)
    expect(bank.transactions[0]).toMatchObject({ providerTxId: 'tl:xyz', importBatchId: null })
  })
  it('does not adopt across accounts or different amounts', () => {
    const csv = importProviderTransactions([], [p({ providerTxId: 'csv:a:1', amountMinor: -500 })], { ...opts, importBatchId: 'b', dropStalePending: false })
    const bank = importProviderTransactions(csv.transactions, [p({ providerTxId: 'tl:1', amountMinor: -501 }), p({ accountId: 'a2', providerTxId: 'tl:2', amountMinor: -500 })], opts)
    expect(bank.transactions).toHaveLength(3)
  })
})
