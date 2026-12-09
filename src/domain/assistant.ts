import {
  endOfDay,
  endOfMonth,
  endOfYear,
  format,
  startOfDay,
  startOfMonth,
  startOfYear,
  subDays,
  subMonths,
  subYears,
} from 'date-fns'
import type { Budget, Category, Subscription, Transaction } from './types'
import {
  budgetProgress,
  categoryLookup,
  daysInRange,
  inRange,
  monthRange,
  spendingByCategory,
  spendingByMerchant,
  spendingContribution,
  totals,
  weekRange,
  type DateRange,
} from './finance'
import { annualCost, monthlyCost } from './subscriptions'
import { formatMoney } from '@/lib/money'

/**
 * Local financial query engine.
 *
 * Phase 1: answers questions directly from your data with deterministic
 * calculations ("offline analysis"). Phase 5: these same functions become
 * the *tools* Claude is allowed to call on the backend — Claude receives only
 * the aggregated results, never raw database access, so it cannot invent
 * figures.
 */

export interface AssistantContext {
  transactions: Transaction[]
  categories: Category[]
  subscriptions: Subscription[]
  budgets: Budget[]
  warningPercent: number
  weekStartsOn: 0 | 1
  now: Date
}

export interface AssistantAnswer {
  text: string
  /** How the figure was calculated — shown in a collapsible "How I worked this out". */
  calculation: string[]
  rangeLabel?: string
  caveats: string[]
}

const gbp = (minor: number) => formatMoney(minor, 'GBP')

interface ParsedRange {
  range: DateRange
  label: string
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

export function parseRange(q: string, now: Date, weekStartsOn: 0 | 1, fallback: 'month' | 'year' = 'month'): ParsedRange {
  const s = q.toLowerCase()
  const lastN = /last (\d{1,3}) (day|week|month)s?/.exec(s)
  if (lastN) {
    const n = Number(lastN[1])
    const start = lastN[2] === 'day' ? subDays(now, n - 1) : lastN[2] === 'week' ? subDays(now, n * 7 - 1) : subMonths(now, n)
    return { range: { start: startOfDay(start), end: now }, label: `the last ${n} ${lastN[2]}${n === 1 ? '' : 's'}` }
  }
  if (/\btoday\b/.test(s)) return { range: { start: startOfDay(now), end: now }, label: 'today' }
  if (/\byesterday\b/.test(s)) {
    const y = subDays(now, 1)
    return { range: { start: startOfDay(y), end: endOfDay(y) }, label: 'yesterday' }
  }
  if (/\blast week\b/.test(s)) {
    const r = weekRange(subDays(now, 7), weekStartsOn)
    return { range: r, label: `last week (${format(r.start, 'd MMM')} – ${format(r.end, 'd MMM')})` }
  }
  if (/\bthis week\b/.test(s)) {
    const r = weekRange(now, weekStartsOn)
    return { range: { start: r.start, end: now }, label: `this week (from ${format(r.start, 'd MMM')})` }
  }
  if (/\blast month\b/.test(s)) {
    const r = monthRange(subMonths(now, 1))
    return { range: r, label: format(r.start, 'MMMM yyyy') }
  }
  if (/\blast year\b/.test(s)) {
    const y = subYears(now, 1)
    return { range: { start: startOfYear(y), end: endOfYear(y) }, label: format(y, 'yyyy') }
  }
  if (/\b(this year|year to date|ytd|so far this year)\b/.test(s)) {
    return { range: { start: startOfYear(now), end: now }, label: `${format(now, 'yyyy')} so far` }
  }
  if (/\b(past|last) (12 months|year)\b/.test(s)) {
    return { range: { start: startOfMonth(subMonths(now, 11)), end: now }, label: 'the last 12 months' }
  }
  const monthIdx = MONTHS.findIndex((m) => new RegExp(`\\b${m}\\b`).test(s))
  if (monthIdx >= 0) {
    let year = now.getFullYear()
    if (monthIdx > now.getMonth()) year -= 1
    const d = new Date(year, monthIdx, 1)
    return { range: { start: startOfMonth(d), end: endOfMonth(d) }, label: format(d, 'MMMM yyyy') }
  }
  if (fallback === 'year') return { range: { start: startOfYear(now), end: now }, label: `${format(now, 'yyyy')} so far` }
  return { range: { start: startOfMonth(now), end: now }, label: `${format(now, 'MMMM yyyy')} so far` }
}

const CATEGORY_SYNONYMS: Record<string, string[]> = {
  takeaways: ['takeaway', 'takeaways', 'delivery', 'deliveroo', 'food delivery'],
  eating_out: ['eating out', 'restaurants', 'restaurant', 'dining', 'coffee', 'cafes'],
  groceries: ['groceries', 'grocery', 'supermarket', 'food shopping'],
  transport: ['transport', 'travel cards', 'commute', 'commuting', 'trains', 'tfl'],
  subscriptions: ['subscriptions', 'streaming'],
  bills: ['bills', 'utilities', 'energy'],
  gaming: ['gaming', 'games', 'video games'],
  shopping: ['shopping', 'clothes', 'online shopping'],
}

function findCategory(q: string, categories: Category[]): Category | undefined {
  const s = q.toLowerCase()
  for (const c of categories) {
    const words = [c.name.toLowerCase(), ...(CATEGORY_SYNONYMS[c.id] ?? [])]
    if (words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(s))) return c
  }
  return undefined
}

function findMerchant(q: string, transactions: Transaction[]): string | undefined {
  const s = q.toLowerCase()
  const names = new Map<string, string>()
  for (const t of transactions) {
    const n = t.merchantName.trim()
    if (n.length >= 2) names.set(n.toLowerCase(), n)
  }
  // Longest merchant name mentioned in the question wins.
  let best: string | undefined
  for (const [lower, original] of names) {
    if (lower.length < 3) continue
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (new RegExp(`\\b${escaped}\\b`).test(s) && (!best || lower.length > best.length)) best = original
  }
  return best
}

function dataCoverage(ctx: AssistantContext, range: DateRange): string[] {
  const caveats: string[] = []
  if (ctx.transactions.length === 0) return ['No transactions are available yet.']
  const earliest = ctx.transactions.reduce((m, t) => (t.bookedAt < m ? t.bookedAt : m), ctx.transactions[0].bookedAt)
  if (new Date(earliest) > range.start) {
    caveats.push(`Your data only starts on ${format(new Date(earliest), 'd MMM yyyy')}, so this period is incomplete.`)
  }
  const pending = ctx.transactions.filter((t) => t.status === 'pending' && inRange(t, range)).length
  if (pending > 0) caveats.push(`${pending} pending transaction${pending === 1 ? ' is' : 's are'} included and may still change.`)
  const review = ctx.transactions.filter((t) => t.needsReview && inRange(t, range)).length
  if (review > 0) caveats.push(`${review} transaction${review === 1 ? '' : 's'} in this period still need a category review.`)
  return caveats
}

const RULES_NOTE = 'Transfers between your own accounts and excluded transactions are ignored; refunds reduce spending.'

// ---------------------------------------------------------------------------
// Tools — Phase 5 exposes these to Claude.
// ---------------------------------------------------------------------------

export function answerSpend(ctx: AssistantContext, q: string): AssistantAnswer {
  const merchant = findMerchant(q, ctx.transactions)
  const category = merchant ? undefined : findCategory(q, ctx.categories)
  const { range, label } = parseRange(q, ctx.now, ctx.weekStartsOn, merchant ? 'year' : 'month')
  const txs = ctx.transactions.filter((t) => inRange(t, range))

  if (merchant) {
    const key = merchant.toLowerCase()
    const matches = txs.filter((t) => t.merchantName.toLowerCase() === key || t.merchantName.toLowerCase().startsWith(key + ' '))
    const spent = matches.reduce((s, t) => s + spendingContribution(t), 0)
    const purchases = matches.filter((t) => t.kind === 'expense' && !t.excluded).length
    const refunds = matches.filter((t) => t.kind === 'refund' && !t.excluded)
    return {
      text: `You spent **${gbp(spent)}** at **${merchant}** in ${label}, across ${purchases} purchase${purchases === 1 ? '' : 's'}.${
        refunds.length ? ` That's after ${refunds.length} refund${refunds.length === 1 ? '' : 's'} totalling ${gbp(refunds.reduce((s, t) => s + t.baseAmountMinor, 0))}.` : ''
      }${purchases ? ` Average purchase: ${gbp(Math.round(spent / purchases))}.` : ''}`,
      calculation: [`Matched transactions whose merchant is "${merchant}" between ${format(range.start, 'd MMM yyyy')} and ${format(range.end, 'd MMM yyyy')}.`, RULES_NOTE],
      rangeLabel: label,
      caveats: dataCoverage(ctx, range),
    }
  }

  if (category) {
    const lookup = spendingByCategory(txs, range).find((c) => c.categoryId === category.id)
    const spent = lookup?.amount ?? 0
    const prev = previousEquivalent(range)
    const prevSpent = spendingByCategory(ctx.transactions, prev).find((c) => c.categoryId === category.id)?.amount ?? 0
    const change = prevSpent ? Math.round(((spent - prevSpent) / prevSpent) * 100) : null
    return {
      text: `You spent **${gbp(spent)}** on **${category.name}** in ${label} (${lookup?.count ?? 0} transactions).${
        change !== null ? ` That's ${change >= 0 ? `${change}% more` : `${Math.abs(change)}% less`} than the previous equivalent period (${gbp(prevSpent)}).` : ''
      }`,
      calculation: [
        `Summed transactions categorised as ${category.name} from ${format(range.start, 'd MMM yyyy')} to ${format(range.end, 'd MMM yyyy')}.`,
        `Compared with ${format(prev.start, 'd MMM')} – ${format(prev.end, 'd MMM yyyy')}.`,
        RULES_NOTE,
      ],
      rangeLabel: label,
      caveats: dataCoverage(ctx, range),
    }
  }

  const t = totals(ctx.transactions, range)
  const top = spendingByCategory(ctx.transactions, range).slice(0, 3)
  const lk = categoryLookup(ctx.categories)
  return {
    text: `You spent **${gbp(t.spending)}** in ${label}.${
      top.length ? ` Your biggest categories were ${top.map((c) => `${lk(c.categoryId).name} (${gbp(c.amount)})`).join(', ')}.` : ''
    }${t.refunds ? ` This already accounts for ${gbp(t.refunds)} of refunds.` : ''}`,
    calculation: [`Total of all expenses minus refunds between ${format(range.start, 'd MMM yyyy')} and ${format(range.end, 'd MMM yyyy')}.`, RULES_NOTE],
    rangeLabel: label,
    caveats: dataCoverage(ctx, range),
  }
}

function previousEquivalent(range: DateRange): DateRange {
  const isFullMonth = range.start.getDate() === 1
  if (isFullMonth) {
    const prevStart = startOfMonth(subMonths(range.start, 1))
    const dayOffset = Math.round((range.end.getTime() - range.start.getTime()) / 864e5)
    const prevEnd = new Date(Math.min(endOfMonth(prevStart).getTime(), prevStart.getTime() + dayOffset * 864e5 + 864e5 - 1))
    return { start: prevStart, end: prevEnd }
  }
  const len = range.end.getTime() - range.start.getTime()
  return { start: new Date(range.start.getTime() - len - 1), end: new Date(range.start.getTime() - 1) }
}

export function answerCompare(ctx: AssistantContext): AssistantAnswer {
  const now = ctx.now
  const thisRange = { start: startOfMonth(now), end: now }
  const lastRange = previousEquivalent(thisRange)
  const lastFull = monthRange(subMonths(now, 1))
  const a = totals(ctx.transactions, thisRange)
  const b = totals(ctx.transactions, lastRange)
  const bFull = totals(ctx.transactions, lastFull)
  const diff = a.spending - b.spending
  const thisCats = spendingByCategory(ctx.transactions, thisRange)
  const lastCats = new Map(spendingByCategory(ctx.transactions, lastRange).map((c) => [c.categoryId, c.amount]))
  const lk = categoryLookup(ctx.categories)
  const movers = thisCats
    .map((c) => ({ id: c.categoryId, delta: c.amount - (lastCats.get(c.categoryId) ?? 0) }))
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta))
    .slice(0, 3)
  const day = now.getDate()
  return {
    text: `So far this month (to day ${day}) you've spent **${gbp(a.spending)}**, compared with **${gbp(b.spending)}** over the same days last month — ${
      diff === 0 ? 'exactly the same' : diff > 0 ? `**${gbp(diff)} more**` : `**${gbp(-diff)} less**`
    }. Last month's full total was ${gbp(bFull.spending)}.${
      movers.length ? `\n\nBiggest changes:\n${movers.map((m) => `- ${lk(m.id).name}: ${m.delta >= 0 ? '+' : '−'}${gbp(Math.abs(m.delta))}`).join('\n')}` : ''
    }`,
    calculation: [
      `This month: ${format(thisRange.start, 'd MMM')} – ${format(thisRange.end, 'd MMM yyyy')}.`,
      `Same period last month: ${format(lastRange.start, 'd MMM')} – ${format(lastRange.end, 'd MMM yyyy')} (like-for-like, so a part-month isn't compared with a full month).`,
      RULES_NOTE,
    ],
    rangeLabel: `${format(now, 'MMMM')} vs ${format(lastFull.start, 'MMMM yyyy')}`,
    caveats: dataCoverage(ctx, lastRange),
  }
}

export function answerBiggest(ctx: AssistantContext, q: string): AssistantAnswer {
  const { range, label } = parseRange(q, ctx.now, ctx.weekStartsOn, /purchase|single|transaction/.test(q.toLowerCase()) ? 'year' : 'month')
  const lk = categoryLookup(ctx.categories)
  const wantsSingle = /(purchase|transaction|single|most expensive)/i.test(q)
  const expenses = ctx.transactions
    // Rent and household bills aren't "purchases", so they're left out of single-purchase answers.
    .filter((t) => inRange(t, range) && t.kind === 'expense' && !t.excluded && !['rent', 'bills'].includes(t.categoryId))
    .sort((a, b) => a.baseAmountMinor - b.baseAmountMinor)
  if (wantsSingle) {
    const top = expenses.slice(0, 5)
    if (!top.length) return { text: `I couldn't find any purchases in ${label}.`, calculation: [], rangeLabel: label, caveats: dataCoverage(ctx, range) }
    return {
      text: `Your most expensive purchase in ${label} was **${gbp(-top[0].baseAmountMinor)}** at **${top[0].merchantName}** on ${format(new Date(top[0].bookedAt), 'd MMM yyyy')} (${lk(top[0].categoryId).name}).\n\nNext largest:\n${top
        .slice(1)
        .map((t) => `- ${t.merchantName} — ${gbp(-t.baseAmountMinor)} (${format(new Date(t.bookedAt), 'd MMM')})`)
        .join('\n')}`,
      calculation: [`Sorted every expense between ${format(range.start, 'd MMM yyyy')} and ${format(range.end, 'd MMM yyyy')} by amount.`, 'Rent and household bills are left out because they are not purchases; transfers are ignored.'],
      rangeLabel: label,
      caveats: dataCoverage(ctx, range),
    }
  }
  const cats = spendingByCategory(ctx.transactions, range).slice(0, 5)
  const t = totals(ctx.transactions, range)
  return {
    text: `Your biggest expenses in ${label}:\n${cats
      .map((c, i) => `${i + 1}. **${lk(c.categoryId).name}** — ${gbp(c.amount)} (${Math.round((c.amount / Math.max(1, t.spending)) * 100)}% of spending)`)
      .join('\n')}`,
    calculation: [`Grouped spending by category between ${format(range.start, 'd MMM yyyy')} and ${format(range.end, 'd MMM yyyy')}.`, RULES_NOTE],
    rangeLabel: label,
    caveats: dataCoverage(ctx, range),
  }
}

export function answerSubscriptions(ctx: AssistantContext): AssistantAnswer {
  const active = ctx.subscriptions.filter((s) => s.status !== 'dismissed')
  const monthly = active.reduce((s, x) => s + monthlyCost(x), 0)
  if (!active.length) return { text: "I haven't detected any recurring payments yet.", calculation: [], caveats: [] }
  return {
    text: `You have **${active.length} recurring payments** costing about **${gbp(monthly)} a month** (${gbp(active.reduce((s, x) => s + annualCost(x), 0))} a year):\n${active
      .map((s) => `- **${s.name}** — ${gbp(s.amountMinor)} ${s.frequency}${s.status === 'detected' ? ' _(detected, not yet confirmed)_' : ''}`)
      .join('\n')}`,
    calculation: [
      'Recurring payments are detected from repeated payments to the same merchant at a regular interval with a consistent amount.',
      'Monthly cost = typical charge × payments per month (weekly × 52/12, yearly ÷ 12).',
    ],
    caveats: active.some((s) => s.status === 'detected') ? ['Some of these are automatically detected — confirm or dismiss them on the Subscriptions page.'] : [],
  }
}

export function answerSavings(ctx: AssistantContext, q: string): AssistantAnswer {
  const { range, label } = parseRange(q, ctx.now, ctx.weekStartsOn)
  const t = totals(ctx.transactions, range)
  const rate = t.income > 0 ? Math.round((t.net / t.income) * 100) : null
  return {
    text:
      t.income === 0
        ? `I can't see any income in ${label} yet, so I can't calculate savings. You've spent ${gbp(t.spending)} so far.`
        : `In ${label} your income was **${gbp(t.income)}** and your spending was **${gbp(t.spending)}**, so you ${t.net >= 0 ? 'saved' : 'overspent by'} **${gbp(Math.abs(t.net))}**${rate !== null && t.net >= 0 ? ` — a savings rate of ${rate}%` : ''}.`,
    calculation: [
      'Savings = income − spending.',
      'Income only counts payments classified as income (salary, interest etc.) — transfers in from your own accounts and refunds are not income.',
      RULES_NOTE,
    ],
    rangeLabel: label,
    caveats: dataCoverage(ctx, range),
  }
}

export function answerIncome(ctx: AssistantContext, q: string): AssistantAnswer {
  const { range, label } = parseRange(q, ctx.now, ctx.weekStartsOn)
  const t = totals(ctx.transactions, range)
  const incomeTx = ctx.transactions.filter((x) => inRange(x, range) && x.kind === 'income' && !x.excluded)
  const bySource = new Map<string, number>()
  for (const x of incomeTx) bySource.set(x.merchantName, (bySource.get(x.merchantName) ?? 0) + x.baseAmountMinor)
  return {
    text: `Your income in ${label} was **${gbp(t.income)}**${
      bySource.size ? `:\n${[...bySource.entries()].sort((a, b) => b[1] - a[1]).map(([n, v]) => `- ${n}: ${gbp(v)}`).join('\n')}` : '.'
    }${t.transferVolume ? `\n\n${gbp(t.transferVolume)} also moved in from your own accounts — that's a transfer, not income.` : ''}`,
    calculation: ['Only transactions classified as income are counted.', 'Transfers between your own accounts and refunds are excluded.'],
    rangeLabel: label,
    caveats: dataCoverage(ctx, range),
  }
}

export function answerAverage(ctx: AssistantContext, q: string): AssistantAnswer {
  const s = q.toLowerCase()
  const per = /\bday|daily\b/.test(s) ? 'day' : /\bmonth|monthly\b/.test(s) ? 'month' : 'week'
  const range: DateRange = { start: startOfDay(subDays(ctx.now, 89)), end: ctx.now }
  const t = totals(ctx.transactions, range)
  const days = daysInRange(range)
  const value = per === 'day' ? t.spending / days : per === 'week' ? (t.spending / days) * 7 : (t.spending / days) * 30.44
  return {
    text: `Over the last 90 days you spent **${gbp(t.spending)}**, which works out at about **${gbp(Math.round(value))} per ${per}** on average.`,
    calculation: [`${gbp(t.spending)} ÷ ${days} days${per === 'week' ? ' × 7' : per === 'month' ? ' × 30.44' : ''}.`, RULES_NOTE, 'Rent and bills are included in the average.'],
    rangeLabel: `${format(range.start, 'd MMM')} – ${format(range.end, 'd MMM yyyy')}`,
    caveats: dataCoverage(ctx, range),
  }
}

export function answerReduce(ctx: AssistantContext): AssistantAnswer {
  const range: DateRange = { start: startOfMonth(subMonths(ctx.now, 3)), end: endOfMonth(subMonths(ctx.now, 1)) }
  const lk = categoryLookup(ctx.categories)
  const discretionary = new Set(['eating_out', 'takeaways', 'shopping', 'entertainment', 'gaming', 'subscriptions'])
  const cats = spendingByCategory(ctx.transactions, range).filter((c) => discretionary.has(c.categoryId)).slice(0, 4)
  const merchants = spendingByMerchant(ctx.transactions, range)
    .filter((m) => discretionary.has(m.categoryId))
    .slice(0, 3)
  const unconfirmed = ctx.subscriptions.filter((s) => s.status === 'detected')
  const overBudgets = ctx.budgets
    .map((b) => budgetProgress(b, ctx.transactions, ctx.now, ctx.warningPercent, ctx.weekStartsOn))
    .filter((p) => p.state !== 'ok')
  const lines: string[] = []
  for (const c of cats) lines.push(`- **${lk(c.categoryId).name}** averages ${gbp(Math.round(c.amount / 3))}/month. Cutting it by a quarter would save ~${gbp(Math.round(c.amount / 12))}/month.`)
  if (merchants.length) lines.push(`- Your most frequent discretionary merchants: ${merchants.map((m) => `${m.merchant} (${m.count}×, ${gbp(m.amount)})`).join(', ')}.`)
  if (unconfirmed.length) lines.push(`- Review ${unconfirmed.length} detected subscription${unconfirmed.length === 1 ? '' : 's'} (${unconfirmed.map((u) => u.name).join(', ')}) — cancel any you don't use.`)
  for (const p of overBudgets) lines.push(`- **${lk(p.budget.categoryId).name}** budget is at ${Math.round(p.percentUsed)}% for this ${p.budget.period === 'monthly' ? 'month' : 'week'}.`)
  return {
    text: `Based on your last three full months, here's where you have the most room to cut back:\n${lines.join('\n')}`,
    calculation: [`Looked at discretionary categories between ${format(range.start, 'd MMM yyyy')} and ${format(range.end, 'd MMM yyyy')} (rent, bills, groceries and transport are treated as essential).`, RULES_NOTE],
    rangeLabel: `${format(range.start, 'MMM')} – ${format(range.end, 'MMM yyyy')}`,
    caveats: ['These are suggestions based on your spending patterns, not financial advice.'],
  }
}

/** Route a natural-language question to the right tool. */
export function answerQuestion(ctx: AssistantContext, question: string): AssistantAnswer {
  const q = question.toLowerCase()
  if (!ctx.transactions.length) {
    return { text: "There's no transaction data yet. Import a bank statement or add an account first.", calculation: [], caveats: [] }
  }
  if (/\b(subscriptions?|recurring|direct debits?)\b/.test(q) && !/\bspen[dt]\b.*\bon subscriptions\b/.test(q)) return answerSubscriptions(ctx)
  if (/\b(compare|comparison|vs\.?|versus)\b/.test(q) || /than last month/.test(q)) return answerCompare(ctx)
  if (/\b(reduce|cut|cut back|save more|saving money|spend less|where could i)\b/.test(q)) return answerReduce(ctx)
  if (/\b(sav(e|ed|ing|ings))\b/.test(q)) return answerSavings(ctx, q)
  if (/\b(biggest|largest|most expensive|top)\b/.test(q)) return answerBiggest(ctx, q)
  if (/\b(average|on average|typical|per week|per day|per month|each week|each month|each day)\b/.test(q)) return answerAverage(ctx, q)
  if (/\b(income|earn|earned|salary|paid me|got paid)\b/.test(q)) return answerIncome(ctx, q)
  if (/\b(spend|spent|spending|cost|pay|paid|how much)\b/.test(q)) return answerSpend(ctx, q)
  return {
    text: "I can answer questions about your spending, income, savings, merchants, categories, budgets and subscriptions. Try one of the suggestions below, or ask something like *\"How much did I spend on groceries last month?\"*",
    calculation: [],
    caveats: ['Offline analysis understands a fixed set of question types. Full natural-language answers arrive when Claude is connected (Phase 5).'],
  }
}

export interface MonthlySummary {
  month: Date
  spending: number
  income: number
  net: number
  previousSpending: number
  topCategories: { categoryId: string; amount: number }[]
  biggestPurchase: Transaction | null
  subscriptionsMonthly: number
  budgetsOver: number
  budgetsTotal: number
  highlights: string[]
}

export function monthlySummary(ctx: AssistantContext, month: Date): MonthlySummary {
  const range = monthRange(month)
  const prev = monthRange(subMonths(month, 1))
  const t = totals(ctx.transactions, range)
  const p = totals(ctx.transactions, prev)
  const cats = spendingByCategory(ctx.transactions, range)
  const prevCats = new Map(spendingByCategory(ctx.transactions, prev).map((c) => [c.categoryId, c.amount]))
  const lk = categoryLookup(ctx.categories)
  const biggest =
    ctx.transactions
      .filter((x) => inRange(x, range) && x.kind === 'expense' && !x.excluded && !['rent', 'bills'].includes(x.categoryId))
      .sort((a, b) => a.baseAmountMinor - b.baseAmountMinor)[0] ?? null
  const budgetResults = ctx.budgets
    .filter((b) => b.period === 'monthly')
    .map((b) => budgetProgress(b, ctx.transactions, endOfMonth(month), ctx.warningPercent, ctx.weekStartsOn))
  const highlights: string[] = []
  const delta = t.spending - p.spending
  if (p.spending) highlights.push(`Spending was ${gbp(Math.abs(delta))} ${delta >= 0 ? 'higher' : 'lower'} than ${format(prev.start, 'MMMM')} (${Math.round((Math.abs(delta) / p.spending) * 100)}%).`)
  if (t.income) highlights.push(`You kept ${Math.round((t.net / t.income) * 100)}% of your income.`)
  const riser = cats
    .map((c) => ({ ...c, delta: c.amount - (prevCats.get(c.categoryId) ?? 0) }))
    .sort((a, b) => b.delta - a.delta)[0]
  if (riser && riser.delta > 0) highlights.push(`${lk(riser.categoryId).name} rose the most: +${gbp(riser.delta)}.`)
  const overCount = budgetResults.filter((b) => b.state === 'over').length
  if (budgetResults.length) highlights.push(`${budgetResults.length - overCount} of ${budgetResults.length} monthly budgets stayed on track.`)
  return {
    month,
    spending: t.spending,
    income: t.income,
    net: t.net,
    previousSpending: p.spending,
    topCategories: cats.slice(0, 5).map((c) => ({ categoryId: c.categoryId, amount: c.amount })),
    biggestPurchase: biggest,
    subscriptionsMonthly: ctx.subscriptions.filter((s) => s.status !== 'dismissed').reduce((s, x) => s + monthlyCost(x), 0),
    budgetsOver: overCount,
    budgetsTotal: budgetResults.length,
    highlights,
  }
}

export const SUGGESTED_QUESTIONS = [
  'How much did I spend this month?',
  'How much did I spend on takeaways?',
  'How much have I spent on Amazon this year?',
  'What are my biggest expenses?',
  'Compare my spending this month to last month',
  'Which subscriptions am I paying for?',
  'Where could I reduce my spending?',
  'How much money did I save last month?',
  'What was my most expensive purchase?',
  'How much do I spend on average each week?',
]
