import { describe, expect, it } from 'vitest'
import { DEFAULT_CATEGORIES } from './categories'
import { matchesSearch, parseSearch } from './search'
import type { Transaction } from './types'

// Tuesday 9 December 2026, midday
const now = new Date(2026, 11, 9, 12, 0, 0)
const p = (q: string) => parseSearch(q, { categories: DEFAULT_CATEGORIES, now, weekStartsOn: 1 })
const day = (y: number, m: number, d: number) => new Date(y, m, d, 12).toISOString()

let n = 0
const tx = (merchant: string, amount: number, bookedAt: string, categoryId = 'other', kind: Transaction['kind'] = amount < 0 ? 'expense' : 'income', accountId = 'monzo-acc'): Transaction => ({
  id: `t${++n}`,
  accountId,
  providerTxId: null,
  status: 'booked',
  bookedAt,
  amountMinor: amount,
  currency: 'GBP',
  baseAmountMinor: amount,
  merchantName: merchant,
  description: merchant.toUpperCase(),
  categoryId,
  categorySource: 'keyword',
  confidence: 1,
  needsReview: false,
  kind,
  excluded: false,
  personal: true,
  notes: '',
  isManual: true,
  transferPairId: null,
  importBatchId: null,
  createdAt: bookedAt,
  updatedAt: bookedAt,
})
const bankOf = (id: string) => (id === 'monzo-acc' ? 'monzo' : 'barclays') as 'monzo' | 'barclays'
const find = (q: string, list: Transaction[]) => list.filter((t) => matchesSearch(t, p(q), bankOf)).map((t) => t.merchantName)

describe('smart search: understanding the query', () => {
  it('reads "tesco over £20"', () => {
    const s = p('tesco over £20')
    expect(s.words).toEqual(['tesco'])
    expect(s.minMinor).toBe(2001)
    expect(s.maxMinor).toBeNull()
    expect(s.chips).toEqual(['“tesco”', 'over £20'])
  })

  it('reads "eating out last month" as a category and the previous calendar month', () => {
    const s = p('eating out last month')
    expect(s.words).toEqual([])
    expect(s.categoryIds).toEqual(['eating_out'])
    expect(s.range!.start).toEqual(new Date(2026, 10, 1))
    expect(s.range!.end.getDate()).toBe(30)
    expect(s.chips).toContain('last month (November)')
  })

  it('understands amount ranges and limits in several phrasings', () => {
    expect([p('between £5 and £15').minMinor, p('between £5 and £15').maxMinor]).toEqual([500, 1500])
    expect([p('£15-£5').minMinor, p('£15-£5').maxMinor]).toEqual([500, 1500])
    expect(p('under 10 pounds').maxMinor).toBe(999)
    expect(p('at least £7.50').minMinor).toBe(750)
    expect(p('more than 100').minMinor).toBe(10001)
    expect([p('£12.99').minMinor, p('£12.99').maxMinor]).toEqual([1299, 1299])
    expect([p('£20').minMinor, p('£20').maxMinor]).toEqual([2000, 2099])
  })

  it('understands dates', () => {
    expect(p('today').range!.start).toEqual(new Date(2026, 11, 9))
    expect(p('yesterday').range!.start).toEqual(new Date(2026, 11, 8))
    expect(p('this week').range!.start).toEqual(new Date(2026, 11, 7)) // Monday
    expect(p('last 7 days').range!.start).toEqual(new Date(2026, 11, 3))
    expect(p('in november').range!.start).toEqual(new Date(2026, 10, 1))
    expect(p('march').range!.start).toEqual(new Date(2026, 2, 1))
    expect(p('christmas shopping dec 2025').range!.start).toEqual(new Date(2025, 11, 1))
    expect(p('since october').range!.end.getDate()).toBe(9)
  })

  it('treats a future month without a year as last year', () => {
    const march = parseSearch('november', { categories: DEFAULT_CATEGORIES, now: new Date(2026, 2, 3) })
    expect(march.range!.start).toEqual(new Date(2025, 10, 1))
  })

  it('does not mistake ordinary words for months, amounts or categories', () => {
    expect(p('may contain').range).toBeNull()
    expect(p('may contain').words).toEqual(['may', 'contain'])
    expect(p('in may').range!.start).toEqual(new Date(2026, 4, 1))
    expect(p('overground').minMinor).toBeNull()
    expect(p('other').categoryIds).toEqual([])
    expect(p('parental leave').categoryIds).toEqual([])
  })

  it('understands income/spending, banks and category synonyms', () => {
    expect(p('income this year').kind).toBe('income')
    expect(p('spent on uber').kind).toBe('expense')
    expect(p('spent on uber').words).toEqual(['uber'])
    expect(p('coffee on monzo').bank).toBe('monzo')
    expect(p('coffee on monzo').words).toEqual(['coffee'])
    expect(p('restaurants').categoryIds).toEqual(['eating_out'])
    expect(p('petrol').categoryIds).toEqual(['fuel'])
    expect(p('grocery').categoryIds).toEqual(['groceries'])
  })
})

describe('smart search: matching transactions', () => {
  const list = [
    tx('Tesco', -2550, day(2026, 11, 2), 'groceries'),
    tx('Tesco', -899, day(2026, 11, 3), 'groceries'),
    tx('Tesco Express', -3100, day(2026, 10, 20), 'groceries', 'expense', 'barclays-acc'),
    tx('Dishoom', -4200, day(2026, 10, 14), 'eating_out'),
    tx('Pret A Manger', -425, day(2026, 11, 8), 'eating_out'),
    tx('Northwind Ltd', 250000, day(2026, 10, 28), 'salary'),
  ]

  it('finds exactly what the examples ask for', () => {
    expect(find('tesco over £20', list)).toEqual(['Tesco', 'Tesco Express'])
    expect(find('eating out last month', list)).toEqual(['Dishoom'])
    expect(find('tesco this month', list)).toEqual(['Tesco', 'Tesco'])
    expect(find('tesco on barclays', list)).toEqual(['Tesco Express'])
    expect(find('income', list)).toEqual(['Northwind Ltd'])
    expect(find('pret a manger', list)).toEqual(['Pret A Manger'])
    expect(find('under £5', list)).toEqual(['Pret A Manger'])
  })

  it('plain words still search merchant, description and notes like before', () => {
    expect(find('TESCO', list)).toEqual(['Tesco', 'Tesco', 'Tesco Express'])
    expect(find('express', list)).toEqual(['Tesco Express'])
    expect(find('', list)).toHaveLength(list.length)
  })
})
