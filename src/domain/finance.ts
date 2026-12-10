import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  endOfMonth,
  endOfWeek,
  format,
  isWithinInterval,
  startOfDay,
  startOfMonth,
  startOfWeek,
  subDays,
  subMonths,
} from 'date-fns'
import type { Account, BankId, Budget, Category, Transaction } from './types'
import { TRANSFER_CATEGORY_ID } from './categories'
import { toBaseMinor } from '@/lib/fx'

/**
 * Pure financial calculations. No side effects, no I/O — the same functions
 * will power the dashboard, analytics, budgets and the AI assistant's tools,
 * so every figure in the app comes from one place.
 *
 * CALCULATION RULES
 *  - Spending  = money out with kind "expense"  MINUS refunds (kind "refund").
 *  - Income    = money in with kind "income".
 *  - Transfers between your own accounts are ignored completely.
 *  - Transactions marked "excluded" are ignored completely.
 *  - All aggregates use `baseAmountMinor` (GBP minor units).
 */

export interface DateRange {
  start: Date
  end: Date
}

export function inRange(tx: Transaction, range: DateRange) {
  const t = Date.parse(tx.bookedAt)
  return t >= range.start.getTime() && t <= range.end.getTime()
}

export function countsTowardTotals(tx: Transaction) {
  return !tx.excluded && tx.kind !== 'transfer'
}

/** Spending contribution in pence: positive for expenses, negative for refunds. */
export function spendingContribution(tx: Transaction): number {
  if (!countsTowardTotals(tx)) return 0
  if (tx.kind === 'expense') return -tx.baseAmountMinor // amount is negative → positive spend
  if (tx.kind === 'refund') return -tx.baseAmountMinor // amount is positive → reduces spend
  return 0
}

export function incomeContribution(tx: Transaction): number {
  if (!countsTowardTotals(tx)) return 0
  return tx.kind === 'income' ? tx.baseAmountMinor : 0
}

export interface Totals {
  spending: number
  income: number
  refunds: number
  net: number
  transferVolume: number
  count: number
}

export function totals(transactions: Transaction[], range?: DateRange): Totals {
  let spending = 0
  let income = 0
  let refunds = 0
  let transferVolume = 0
  let count = 0
  for (const tx of transactions) {
    if (range && !inRange(tx, range)) continue
    count++
    if (tx.kind === 'transfer' && !tx.excluded) {
      if (tx.baseAmountMinor > 0) transferVolume += tx.baseAmountMinor
      continue
    }
    spending += spendingContribution(tx)
    income += incomeContribution(tx)
    if (tx.kind === 'refund' && countsTowardTotals(tx)) refunds += tx.baseAmountMinor
  }
  return { spending, income, refunds, net: income - spending, transferVolume, count }
}

export function totalBalance(accounts: Account[]): number {
  return accounts
    .filter((a) => a.includeInTotals)
    .reduce((sum, a) => sum + toBaseMinor(a.balanceMinor, a.currency), 0)
}

/**
 * Banks whose reported balance already has pending payments taken off, so they
 * must not be subtracted again. Monzo documents this ("includes pending and
 * settled transactions", docs.monzo.com/open-banking). For every other bank
 * TrueLayer's `current` balance "does not include any pending transactions".
 */
const BALANCE_INCLUDES_PENDING: ReadonlySet<BankId> = new Set<BankId>(['monzo'])

export interface PendingOutlook {
  /** Pending transactions on accounts that count towards the total balance. */
  count: number
  /** Total balance once everything pending has completed. */
  afterMinor: number
  /** Signed effect still to come (negative = money yet to leave). */
  toComeMinor: number
  /** Signed pending amount the bank has already applied to its balance. */
  alreadyAppliedMinor: number
}

/**
 * What the total balance becomes once pending transactions complete. Transfers
 * and "excluded" transactions count here: they still move real money.
 */
export function pendingOutlook(accounts: Account[], transactions: Transaction[]): PendingOutlook {
  const included = new Map(accounts.filter((a) => a.includeInTotals).map((a) => [a.id, a]))
  const pendingByAccount = new Map<string, number>()
  let count = 0
  for (const t of transactions) {
    if (t.status !== 'pending' || !included.has(t.accountId)) continue
    count++
    pendingByAccount.set(t.accountId, (pendingByAccount.get(t.accountId) ?? 0) + t.amountMinor)
  }
  let toComeMinor = 0
  let alreadyAppliedMinor = 0
  for (const [id, minor] of pendingByAccount) {
    const account = included.get(id)!
    const base = toBaseMinor(minor, account.currency)
    if (BALANCE_INCLUDES_PENDING.has(account.bank)) alreadyAppliedMinor += base
    else toComeMinor += base
  }
  return { count, afterMinor: totalBalance(accounts) + toComeMinor, toComeMinor, alreadyAppliedMinor }
}

export function monthRange(date: Date): DateRange {
  return { start: startOfMonth(date), end: endOfMonth(date) }
}

export function weekRange(date: Date, weekStartsOn: 0 | 1 = 1): DateRange {
  return { start: startOfWeek(date, { weekStartsOn }), end: endOfWeek(date, { weekStartsOn }) }
}

export interface CategorySpend {
  categoryId: string
  amount: number
  count: number
}

export function spendingByCategory(transactions: Transaction[], range: DateRange): CategorySpend[] {
  const map = new Map<string, CategorySpend>()
  for (const tx of transactions) {
    if (!inRange(tx, range)) continue
    const c = spendingContribution(tx)
    if (c === 0) continue
    const entry = map.get(tx.categoryId) ?? { categoryId: tx.categoryId, amount: 0, count: 0 }
    entry.amount += c
    if (tx.kind === 'expense') entry.count++
    map.set(tx.categoryId, entry)
  }
  return [...map.values()].filter((e) => e.amount > 0).sort((a, b) => b.amount - a.amount)
}

export interface MerchantSpend {
  merchant: string
  amount: number
  count: number
  categoryId: string
}

export function spendingByMerchant(transactions: Transaction[], range: DateRange): MerchantSpend[] {
  const map = new Map<string, MerchantSpend>()
  for (const tx of transactions) {
    if (!inRange(tx, range)) continue
    const c = spendingContribution(tx)
    if (c === 0) continue
    const key = tx.merchantName.trim().toLowerCase()
    const entry = map.get(key) ?? { merchant: tx.merchantName, amount: 0, count: 0, categoryId: tx.categoryId }
    entry.amount += c
    if (tx.kind === 'expense') entry.count++
    map.set(key, entry)
  }
  return [...map.values()].filter((e) => e.amount > 0).sort((a, b) => b.amount - a.amount)
}

export type Granularity = 'day' | 'week' | 'month'

export interface SeriesPoint {
  key: string
  label: string
  start: Date
  spending: number
  income: number
  net: number
}

/** Build a contiguous time series (empty buckets included) for charts. */
export function timeSeries(
  transactions: Transaction[],
  range: DateRange,
  granularity: Granularity,
  weekStartsOn: 0 | 1 = 1,
): SeriesPoint[] {
  const buckets: SeriesPoint[] = []
  const bucketStart = (d: Date) =>
    granularity === 'day' ? startOfDay(d) : granularity === 'week' ? startOfWeek(d, { weekStartsOn }) : startOfMonth(d)
  const step = (d: Date) => (granularity === 'day' ? addDays(d, 1) : granularity === 'week' ? addWeeks(d, 1) : addMonths(d, 1))
  const labelFmt = granularity === 'day' ? 'd MMM' : granularity === 'week' ? "'w/c' d MMM" : 'MMM yy'

  const index = new Map<number, SeriesPoint>()
  for (let d = bucketStart(range.start); d <= range.end; d = step(d)) {
    const p: SeriesPoint = { key: d.toISOString(), label: format(d, labelFmt), start: d, spending: 0, income: 0, net: 0 }
    buckets.push(p)
    index.set(d.getTime(), p)
  }
  for (const tx of transactions) {
    if (!inRange(tx, range)) continue
    const p = index.get(bucketStart(new Date(tx.bookedAt)).getTime())
    if (!p) continue
    p.spending += spendingContribution(tx)
    p.income += incomeContribution(tx)
  }
  for (const p of buckets) p.net = p.income - p.spending
  return buckets
}

export type RangePreset = '7d' | '30d' | '3m' | '6m' | '12m'

export function presetRange(preset: RangePreset, now = new Date()): { range: DateRange; granularity: Granularity } {
  const end = now
  switch (preset) {
    case '7d':
      return { range: { start: startOfDay(subDays(now, 6)), end }, granularity: 'day' }
    case '30d':
      return { range: { start: startOfDay(subDays(now, 29)), end }, granularity: 'day' }
    case '3m':
      return { range: { start: startOfWeek(subMonths(now, 3), { weekStartsOn: 1 }), end }, granularity: 'week' }
    case '6m':
      return { range: { start: startOfMonth(subMonths(now, 5)), end }, granularity: 'month' }
    case '12m':
      return { range: { start: startOfMonth(subMonths(now, 11)), end }, granularity: 'month' }
  }
}

export interface BudgetProgress {
  budget: Budget
  range: DateRange
  spent: number
  remaining: number
  percentUsed: number
  state: 'ok' | 'warning' | 'over'
  /** Spending per remaining day that keeps you within budget. */
  dailyAllowance: number
  daysLeft: number
}

export function budgetRange(budget: Budget, date: Date, weekStartsOn: 0 | 1 = 1): DateRange {
  return budget.period === 'monthly' ? monthRange(date) : weekRange(date, weekStartsOn)
}

export function budgetProgress(
  budget: Budget,
  transactions: Transaction[],
  date: Date,
  warningPercent: number,
  weekStartsOn: 0 | 1 = 1,
): BudgetProgress {
  const range = budgetRange(budget, date, weekStartsOn)
  let spent = 0
  for (const tx of transactions) {
    if (tx.categoryId !== budget.categoryId || !inRange(tx, range)) continue
    spent += spendingContribution(tx)
  }
  spent = Math.max(0, spent)
  const remaining = budget.limitMinor - spent
  const percentUsed = budget.limitMinor > 0 ? (spent / budget.limitMinor) * 100 : 0
  const state = percentUsed >= 100 ? 'over' : percentUsed >= warningPercent ? 'warning' : 'ok'
  const today = startOfDay(date)
  const daysLeft = Math.max(1, differenceInCalendarDays(range.end, today) + 1)
  return {
    budget,
    range,
    spent,
    remaining,
    percentUsed,
    state,
    daysLeft,
    dailyAllowance: remaining > 0 ? Math.floor(remaining / daysLeft) : 0,
  }
}

/** Progress for the current period plus the previous `periods` periods (oldest first). */
export function budgetHistory(
  budget: Budget,
  transactions: Transaction[],
  now: Date,
  periods: number,
  warningPercent: number,
  weekStartsOn: 0 | 1 = 1,
): BudgetProgress[] {
  const out: BudgetProgress[] = []
  for (let i = periods - 1; i >= 0; i--) {
    const d = budget.period === 'monthly' ? subMonths(now, i) : subDays(now, i * 7)
    const ref = i === 0 ? now : budget.period === 'monthly' ? endOfMonth(d) : endOfWeek(d, { weekStartsOn })
    out.push(budgetProgress(budget, transactions, ref, warningPercent, weekStartsOn))
  }
  return out
}

/**
 * Detect transfers between the user's own accounts: two transactions in
 * different accounts, opposite signs, (near-)equal GBP value, within 3 days.
 * Both legs are re-classified as transfers so they never count as income or
 * spending. FX transfers (e.g. GBP → EUR wallet) are matched within 2 %.
 */
export function detectInternalTransfers(transactions: Transaction[]): Transaction[] {
  // Unchanged transactions keep their identity (only modified ones are copied),
  // so the cloud sync knows exactly which rows to save.
  const patches = new Map<string, Partial<Transaction>>()
  const patch = (id: string, p: Partial<Transaction>) => patches.set(id, { ...patches.get(id), ...p })
  const eligible = (t: Transaction) => !t.transferPairId && !t.isManual && t.categorySource !== 'user'
  const outgoing = transactions.filter((t) => t.baseAmountMinor < 0 && eligible(t))
  const incoming = transactions.filter((t) => t.baseAmountMinor > 0 && eligible(t))
  const used = new Set<string>()

  for (const out of outgoing) {
    const outDate = new Date(out.bookedAt)
    const target = -out.baseAmountMinor
    const sameCurrency = (t: Transaction) => t.currency === out.currency
    const match = incoming.find((inc) => {
      if (used.has(inc.id) || inc.accountId === out.accountId) return false
      const days = Math.abs(differenceInCalendarDays(new Date(inc.bookedAt), outDate))
      if (days > 3) return false
      if (sameCurrency(inc)) return inc.amountMinor === -out.amountMinor
      return Math.abs(inc.baseAmountMinor - target) <= Math.max(50, target * 0.02)
    })
    if (!match) continue
    // Only accept if at least one leg looks like a transfer, or the amounts are exact and round-ish.
    const looksLikeTransfer =
      out.kind === 'transfer' || match.kind === 'transfer' || (match.amountMinor === -out.amountMinor && out.amountMinor % 1000 === 0)
    if (!looksLikeTransfer) continue
    used.add(match.id)
    const leg = { kind: 'transfer' as const, categoryId: TRANSFER_CATEGORY_ID, categorySource: 'pattern' as const, confidence: 0.95, needsReview: false }
    patch(out.id, { ...leg, transferPairId: match.id })
    patch(match.id, { ...leg, transferPairId: out.id })
  }
  // A transfer-looking transaction without a matching leg (e.g. to an account
  // that isn't connected) stays a transfer but is flagged so the user can check.
  for (const t of transactions) {
    if (!patches.has(t.id) && t.kind === 'transfer' && !t.transferPairId && t.confidence < 0.9 && !t.needsReview && t.categorySource !== 'user') {
      patch(t.id, { needsReview: true })
    }
  }
  if (!patches.size) return transactions
  return transactions.map((t) => {
    const p = patches.get(t.id)
    return p ? { ...t, ...p } : t
  })
}

export function categoryLookup(categories: Category[]) {
  const map = new Map(categories.map((c) => [c.id, c]))
  return (id: string): Category =>
    map.get(id) ?? { id, name: 'Unknown', icon: 'CircleDashed', color: '#a1a1aa', group: 'spending', isDefault: false }
}

export function isWithin(date: Date, range: DateRange) {
  return isWithinInterval(date, range)
}

export function daysInRange(range: DateRange) {
  return Math.max(1, differenceInCalendarDays(range.end, range.start) + 1)
}

export interface PayCycle {
  lastPayday: Date
  /** Estimate: one month after the last salary payment. */
  nextPaydayEstimate: Date
  range: DateRange
}

/** Current pay cycle, based on the most recent salary payment in the last 40 days. */
export function currentPayCycle(transactions: Transaction[], now = new Date()): PayCycle | null {
  let latest: Date | null = null
  for (const t of transactions) {
    if (t.kind !== 'income' || t.categoryId !== 'salary' || t.excluded) continue
    const d = new Date(t.bookedAt)
    if (d > now || differenceInCalendarDays(now, d) > 40) continue
    if (!latest || d > latest) latest = d
  }
  if (!latest) return null
  const lastPayday = startOfDay(latest)
  return { lastPayday, nextPaydayEstimate: addMonths(lastPayday, 1), range: { start: lastPayday, end: now } }
}
