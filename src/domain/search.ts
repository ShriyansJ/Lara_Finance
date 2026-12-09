/**
 * "Smart" transaction search: understands plain-English bits of a query such as
 *
 *   tesco over £20            → merchant "tesco", amount > £20
 *   eating out last month     → category Eating out, last calendar month
 *   uber between £5 and £15   → amount range
 *   income in november        → income, 1–30 Nov
 *   coffee on monzo this week → words "coffee", Monzo accounts, this week
 *
 * Everything it doesn't recognise is matched as words against the merchant,
 * description and notes (every word must appear somewhere). Runs locally.
 */
import {
  endOfDay,
  endOfMonth,
  endOfWeek,
  endOfYear,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subDays,
  subMonths,
  subWeeks,
  subYears,
  format,
} from 'date-fns'
import type { BankId, Category, Transaction, TransactionKind } from './types'

export interface ParsedSearch {
  /** Remaining words; each must appear in merchant, description or notes. */
  words: string[]
  /** Inclusive bounds on the amount (pence, ignoring sign). */
  minMinor: number | null
  maxMinor: number | null
  range: { start: Date; end: Date } | null
  categoryIds: string[]
  kind: TransactionKind | null
  bank: BankId | null
  /** Human-readable pieces of what was understood, for showing as chips. */
  chips: string[]
}

export interface SearchContext {
  categories: Category[]
  now?: Date
  weekStartsOn?: 0 | 1
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'

const BANK_WORDS: [RegExp, BankId][] = [
  [/monzo/, 'monzo'],
  [/revolut/, 'revolut'],
  [/santander/, 'santander'],
  [/starling/, 'starling'],
  [/nat ?west/, 'natwest'],
  [/lloyds/, 'lloyds'],
  [/hsbc/, 'hsbc'],
  [/nationwide/, 'nationwide'],
  [/barclays/, 'barclays'],
  [/chase/, 'chase'],
]
const BANK_LABEL: Partial<Record<BankId, string>> = { natwest: 'NatWest', hsbc: 'HSBC' }

/** Extra words people use for the built-in categories. */
const CATEGORY_SYNONYMS: Record<string, string[]> = {
  eating_out: ['restaurants', 'restaurant', 'eating out', 'dining', 'dining out', 'meals out'],
  groceries: ['grocery', 'food shop', 'food shopping', 'supermarket'],
  takeaways: ['takeaway', 'take away', 'take aways', 'delivery'],
  fuel: ['petrol', 'diesel'],
  subscriptions: ['subscription', 'subs'],
  gaming: ['games', 'game'],
  salary: ['wages', 'payday', 'paycheck', 'paycheque'],
  transport: ['travel card', 'trains', 'train', 'buses', 'bus', 'tube'],
  bills: ['bill', 'utilities'],
}

const STOPWORDS = new Set(['in', 'on', 'at', 'for', 'the', 'my', 'from', 'during', 'of', 'to', 'and', 'with', 'transactions', 'transaction', 'payments', 'payment', 'paid', 'all', 'show', 'me', 'find'])

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const pounds = (minor: number) => `£${(minor / 100).toFixed(minor % 100 ? 2 : 0)}`
const MONEY = '£?\\s?(\\d{1,7}(?:[.,]\\d{1,2})?)(?:\\s?(?:pounds?|quid|gbp))?'
const toMinor = (s: string) => Math.round(parseFloat(s.replace(',', '.')) * 100)

export function parseSearch(input: string, ctx: SearchContext): ParsedSearch {
  const now = ctx.now ?? new Date()
  const weekStartsOn = ctx.weekStartsOn ?? 1
  const out: ParsedSearch = { words: [], minMinor: null, maxMinor: null, range: null, categoryIds: [], kind: null, bank: null, chips: [] }
  // Work on a lower-case copy; recognised phrases are blanked out as we go.
  let q = ` ${input.toLowerCase().replace(/[“”"']/g, ' ').replace(/\s+/g, ' ')} `
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void) => {
    const m = re.exec(q)
    if (!m) return false
    if (fn(m) === false) return false
    q = q.slice(0, m.index) + ' ' + q.slice(m.index + m[0].length)
    return true
  }

  // ---- Amounts ---------------------------------------------------------------
  const between = (m: RegExpExecArray) => {
    const [a, b] = [toMinor(m[1]), toMinor(m[2])].sort((x, y) => x - y)
    out.minMinor = a
    out.maxMinor = b
    out.chips.push(`${pounds(a)}–${pounds(b)}`)
  }
  if (!take(new RegExp(`\\s(?:between|from)\\s${MONEY}\\s(?:and|to|-)\\s${MONEY}\\s`), between)) {
    take(new RegExp(`\\s£(\\d{1,7}(?:[.,]\\d{1,2})?)\\s?(?:-|to)\\s?£?(\\d{1,7}(?:[.,]\\d{1,2})?)\\s`), between)
  }
  const cmp: [string, 'min' | 'max', boolean, string][] = [
    ['(?:at least|minimum|min|>=|≥)', 'min', true, 'at least'],
    ['(?:over|above|more than|greater than|bigger than|>)', 'min', false, 'over'],
    ['(?:at most|maximum|max|<=|≤|up to)', 'max', true, 'up to'],
    ['(?:under|below|less than|cheaper than|smaller than|<)', 'max', false, 'under'],
  ]
  for (const [words, side, inclusive, label] of cmp) {
    take(new RegExp(`\\s${words}\\s?${MONEY}\\s`), (m) => {
      const v = toMinor(m[1])
      if (side === 'min') out.minMinor = inclusive ? v : v + 1
      else out.maxMinor = inclusive ? v : Math.max(0, v - 1)
      out.chips.push(`${label} ${pounds(v)}`)
    })
  }
  // A bare "£12.99" means that amount; "£20" means £20.00–£20.99.
  take(/\s£\s?(\d{1,7})(?:[.,](\d{1,2}))?\s/, (m) => {
    if (out.minMinor !== null || out.maxMinor !== null) return false
    const whole = parseInt(m[1], 10) * 100
    if (m[2] !== undefined) {
      const v = whole + parseInt(m[2].padEnd(2, '0'), 10)
      out.minMinor = out.maxMinor = v
      out.chips.push(pounds(v))
    } else {
      out.minMinor = whole
      out.maxMinor = whole + 99
      out.chips.push(`£${m[1]}`)
    }
  })

  // ---- Dates -----------------------------------------------------------------
  const setRange = (start: Date, end: Date, label: string) => {
    out.range = { start, end }
    out.chips.push(label)
  }
  const ws = { weekStartsOn }
  const relative: [RegExp, () => void][] = [
    [/\stoday\s/, () => setRange(startOfDay(now), endOfDay(now), 'today')],
    [/\syesterday\s/, () => setRange(startOfDay(subDays(now, 1)), endOfDay(subDays(now, 1)), 'yesterday')],
    [/\sthis week\s/, () => setRange(startOfWeek(now, ws), endOfDay(now), 'this week')],
    [/\slast week\s/, () => setRange(startOfWeek(subWeeks(now, 1), ws), endOfWeek(subWeeks(now, 1), ws), 'last week')],
    [/\sthis month\s/, () => setRange(startOfMonth(now), endOfDay(now), `this month (${format(now, 'MMMM')})`)],
    [/\slast month\s/, () => {
      const m = subMonths(now, 1)
      setRange(startOfMonth(m), endOfMonth(m), `last month (${format(m, 'MMMM')})`)
    }],
    [/\sthis year\s/, () => setRange(startOfYear(now), endOfDay(now), `this year (${format(now, 'yyyy')})`)],
    [/\slast year\s/, () => {
      const y = subYears(now, 1)
      setRange(startOfYear(y), endOfYear(y), `last year (${format(y, 'yyyy')})`)
    }],
  ]
  let dated = take(/\s(?:last|past|previous)\s(\d{1,3})\s(day|week|month)s?\s/, (m) => {
    const n = parseInt(m[1], 10)
    if (!n) return false
    const start = m[2] === 'day' ? subDays(now, n - 1) : m[2] === 'week' ? subWeeks(now, n) : subMonths(now, n)
    setRange(startOfDay(start), endOfDay(now), `last ${n} ${m[2]}${n === 1 ? '' : 's'}`)
  })
  for (const [re, fn] of relative) if (!dated) dated = take(re, () => void fn())
  if (!dated) {
    take(new RegExp(`\\s((?:in|during|since)\\s)?${MONTH_RE}(?:\\s(\\d{4}))?\\s`), (m) => {
      const [, prefix, month, yearText] = m
      const idx = MONTHS.findIndex((name) => name.startsWith(month.slice(0, 3)))
      if (idx < 0) return false
      // "may" is also an ordinary word: only a month with "in"/"during" or a year.
      if (month === 'may' && !prefix && !yearText) return false
      let year = yearText ? parseInt(yearText, 10) : now.getFullYear()
      if (!yearText && idx > now.getMonth()) year -= 1 // "november" in March means last November
      const start = new Date(year, idx, 1)
      if (prefix?.startsWith('since')) setRange(start, endOfDay(now), `since ${format(start, 'MMMM yyyy')}`)
      else setRange(start, endOfMonth(start), format(start, 'MMMM yyyy'))
    })
  }

  // ---- Kind (income / spending / refunds / transfers) --------------------------
  const kinds: [RegExp, TransactionKind, string][] = [
    [/\s(?:income|earnings|money in|received)\s/, 'income', 'income'],
    [/\s(?:refunds?|refunded)\s/, 'refund', 'refunds'],
    [/\s(?:transfers?|moved)\s/, 'transfer', 'transfers'],
    [/\s(?:spending|spent|spend|expenses?|outgoings|money out|purchases?)\s/, 'expense', 'spending'],
  ]
  for (const [re, kind, label] of kinds) {
    if (out.kind) break
    take(re, () => {
      out.kind = kind
      out.chips.push(label)
    })
  }

  // ---- Bank ("on monzo", "monzo account", "from barclays") ----------------------
  for (const [word, bank] of BANK_WORDS) {
    if (out.bank) break
    take(new RegExp(`\\s(?:(?:on|in|from|with|using)\\s(?:my\\s)?${word.source}(?:\\s(?:account|card))?|${word.source}\\s(?:account|card))\\s`), () => {
      out.bank = bank
      out.chips.push(`${BANK_LABEL[bank] ?? bank[0].toUpperCase() + bank.slice(1)} accounts`)
    })
  }

  // ---- Categories (names, singulars and common synonyms; longest first) ------------
  const phrases: [string, Category][] = []
  for (const c of ctx.categories) {
    if (c.id === 'other') continue // too generic a word to treat as a category
    const name = c.name.toLowerCase()
    phrases.push([name, c])
    if (name.endsWith('s') && name.length > 4) phrases.push([name.slice(0, -1), c])
    for (const syn of CATEGORY_SYNONYMS[c.id] ?? []) phrases.push([syn, c])
  }
  phrases.sort((a, b) => b[0].length - a[0].length)
  for (const [phrase, c] of phrases) {
    if (out.categoryIds.includes(c.id)) continue
    take(new RegExp(`\\s${escape(phrase)}\\s`), () => {
      out.categoryIds.push(c.id)
      out.chips.push(c.name)
    })
  }

  // ---- Remaining words ------------------------------------------------------------
  out.words = q
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}£&]+|[^\p{L}\p{N}£&]+$/gu, ''))
    .filter((w) => w && !STOPWORDS.has(w))
  if (out.words.length) out.chips.unshift(`“${out.words.join(' ')}”`)
  return out
}

/** Does a transaction match a parsed search? */
export function matchesSearch(t: Transaction, s: ParsedSearch, bankOf: (accountId: string) => BankId | undefined): boolean {
  const amount = Math.abs(t.baseAmountMinor)
  if (s.minMinor !== null && amount < s.minMinor) return false
  if (s.maxMinor !== null && amount > s.maxMinor) return false
  if (s.kind && t.kind !== s.kind) return false
  if (s.categoryIds.length && !s.categoryIds.includes(t.categoryId)) return false
  if (s.bank && bankOf(t.accountId) !== s.bank) return false
  if (s.range) {
    const d = new Date(t.bookedAt)
    if (d < s.range.start || d > s.range.end) return false
  }
  if (s.words.length) {
    const hay = `${t.merchantName} ${t.description} ${t.notes}`.toLowerCase()
    if (!s.words.every((w) => hay.includes(w))) return false
  }
  return true
}

/** True when the parser understood something beyond plain words (worth showing chips for). */
export function hasSmartParts(s: ParsedSearch): boolean {
  return s.minMinor !== null || s.maxMinor !== null || !!s.range || s.categoryIds.length > 0 || !!s.kind || !!s.bank
}
