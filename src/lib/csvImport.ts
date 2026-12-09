import Papa from 'papaparse'
import type { CurrencyCode, ImportSource } from '@/domain/types'
import type { ProviderTransaction } from '@/domain/pipeline'
import { currencyExponent } from './money'

/**
 * Bank statement import (CSV fallback for when no API connection exists).
 *
 * Supported:
 *   - Monzo CSV export           (Account → Statements/Export → CSV)
 *   - Revolut CSV statement      (Account → Statement → Excel/CSV)
 *   - Santander text statement   (Online banking → Download transactions → Text file)
 *   - Any other CSV, by mapping its columns
 *
 * Every row gets a stable `providerTxId` so importing the same (or an
 * overlapping) file twice never creates duplicates.
 */

export interface ParsedTable {
  headers: string[]
  rows: string[][]
}

export type DateFormat = 'dmy' | 'ymd' | 'mdy'

export interface ColumnMapping {
  date: string
  /** Used when `date` is empty on a row (e.g. Revolut pending rows have no completed date). */
  dateFallback?: string
  time?: string
  merchant: string
  description?: string
  /** Single signed amount column… */
  amount?: string
  /** …or separate money-in / money-out columns. */
  moneyIn?: string
  moneyOut?: string
  fee?: string
  currency?: string
  id?: string
  balance?: string
  status?: string
  category?: string
  dateFormat: DateFormat
  /** Some banks export spending as positive numbers. */
  invertAmounts?: boolean
}

export interface PreviewRow {
  line: number
  ok: boolean
  skipped?: boolean
  error?: string
  tx?: ProviderTransaction
  balanceMinor?: number
}

// ---------------------------------------------------------------------------
// Reading files
// ---------------------------------------------------------------------------

/** Decode bytes as UTF-8, falling back to Windows-1252 (common for UK bank exports). */
export function decodeStatement(bytes: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8').decode(bytes)
  if (!utf8.includes('\uFFFD')) return utf8.replace(/^\uFEFF/, '')
  try {
    return new TextDecoder('windows-1252').decode(bytes)
  } catch {
    return utf8
  }
}

export function parseCsv(text: string): ParsedTable {
  const result = Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy', delimiter: '' })
  const data = result.data.filter((r) => r.some((c) => c.trim() !== ''))
  // Find the header row: the first row with at least 3 non-empty cells containing a "date"-like column.
  let headerIndex = data.findIndex((r) => r.filter((c) => c.trim()).length >= 3 && r.some((c) => /date/i.test(c)))
  if (headerIndex < 0) headerIndex = 0
  const headers = (data[headerIndex] ?? []).map((h) => h.trim())
  const rows = data.slice(headerIndex + 1).map((r) => headers.map((_, i) => (r[i] ?? '').trim()))
  return { headers, rows }
}

export function isSantanderText(text: string): boolean {
  return /^\s*Date:\s*\d{1,2}\/\d{1,2}\/\d{2,4}/m.test(text) && /^\s*Amount:/m.test(text) && /^\s*Description:/m.test(text)
}

/** Santander's "Text file" download: blocks of `Date:` / `Description:` / `Amount:` / `Balance:` lines. */
export function parseSantanderText(text: string): ParsedTable {
  const lines = text.replace(/\u00a0/g, ' ').split(/\r?\n/)
  const rows: string[][] = []
  let cur: Record<string, string> | null = null
  const flush = () => {
    if (cur?.date) rows.push([cur.date, cur.description ?? '', cur.amount ?? '', cur.balance ?? ''])
    cur = null
  }
  for (const raw of lines) {
    const m = /^\s*(Date|Description|Amount|Balance)\s*:\s*(.*)$/i.exec(raw)
    if (!m) continue
    const key = m[1].toLowerCase()
    if (key === 'date') {
      flush()
      cur = {}
    }
    if (cur) cur[key] = m[2].trim()
  }
  flush()
  return { headers: ['Date', 'Description', 'Amount', 'Balance'], rows }
}

// ---------------------------------------------------------------------------
// Format detection & default column mappings
// ---------------------------------------------------------------------------

const has = (headers: string[], ...names: string[]) => names.every((n) => headers.some((h) => h.toLowerCase() === n.toLowerCase()))
const find = (headers: string[], re: RegExp) => headers.find((h) => re.test(h))

export function detectSource(headers: string[], santanderText: boolean): ImportSource {
  if (santanderText) return 'santander_txt'
  if (has(headers, 'Transaction ID', 'Date', 'Name', 'Amount') && has(headers, 'Category')) return 'monzo_csv'
  if (has(headers, 'Started Date', 'Description', 'Amount', 'State')) return 'revolut_csv'
  return 'generic_csv'
}

export const SOURCE_LABEL: Record<ImportSource, string> = {
  monzo_csv: 'Monzo CSV export',
  revolut_csv: 'Revolut CSV statement',
  santander_txt: 'Santander text statement',
  generic_csv: 'Other bank (CSV)',
}

export function defaultMapping(source: ImportSource, headers: string[]): ColumnMapping {
  switch (source) {
    case 'monzo_csv':
      return {
        date: 'Date',
        time: 'Time',
        merchant: 'Name',
        description: 'Description',
        amount: 'Amount',
        currency: 'Currency',
        id: 'Transaction ID',
        category: 'Category',
        dateFormat: 'dmy',
      }
    case 'revolut_csv':
      return {
        date: 'Completed Date',
        dateFallback: 'Started Date',
        merchant: 'Description',
        description: 'Type',
        amount: 'Amount',
        fee: 'Fee',
        currency: 'Currency',
        balance: 'Balance',
        status: 'State',
        dateFormat: 'ymd',
      }
    case 'santander_txt':
      return { date: 'Date', merchant: 'Description', description: 'Description', amount: 'Amount', balance: 'Balance', dateFormat: 'dmy' }
    case 'generic_csv': {
      const date = find(headers, /date/i) ?? headers[0] ?? ''
      const merchant = find(headers, /merchant|payee|name|counterparty/i) ?? find(headers, /description|details|narrative|memo|reference|transaction$/i) ?? ''
      const description = find(headers, /description|details|narrative|memo|reference/i)
      const amount = find(headers, /^(amount|value|amount \(gbp\)|transaction amount)$/i)
      const moneyIn = amount ? undefined : find(headers, /money in|paid in|credit|^in$/i)
      const moneyOut = amount ? undefined : find(headers, /money out|paid out|debit|^out$/i)
      return {
        date,
        time: find(headers, /^time$/i),
        merchant,
        description: description !== merchant ? description : undefined,
        amount,
        moneyIn,
        moneyOut,
        currency: find(headers, /currency/i),
        balance: find(headers, /balance/i),
        dateFormat: 'dmy',
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Value parsing
// ---------------------------------------------------------------------------

/** "£1,234.56", "-12.3", "(45.00)", "12.00 CR", "1.234,56" → minor units. */
export function parseAmount(raw: string, currency: CurrencyCode = 'GBP'): number | null {
  let s = raw.replace(/\u00a0/g, ' ').trim()
  if (!s) return null
  let negative = false
  if (/^\(.*\)$/.test(s)) {
    negative = true
    s = s.slice(1, -1)
  }
  if (/\bDR$/i.test(s)) {
    negative = true
    s = s.replace(/\s*DR$/i, '')
  }
  s = s.replace(/\s*CR$/i, '')
  s = s.replace(/[A-Z]{3}$/i, '').replace(/[£$€\s]/g, '')
  if (s.startsWith('-')) {
    negative = !negative
    s = s.slice(1)
  } else if (s.startsWith('+')) s = s.slice(1)
  // European decimal comma: 1.234,56 → 1234.56
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.')
  s = s.replace(/,/g, '')
  const m = /^(\d+)(?:\.(\d+))?$/.exec(s)
  if (!m) return null
  const exp = currencyExponent(currency)
  const frac = (m[2] ?? '').padEnd(exp, '0')
  if (frac.length > exp && /[1-9]/.test(frac.slice(exp))) return null
  const minor = Number(m[1]) * 10 ** exp + Number(frac.slice(0, exp) || '0')
  if (!Number.isSafeInteger(minor)) return null
  return negative ? -minor : minor
}

export function guessDateFormat(values: string[]): DateFormat {
  for (const v of values) {
    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(v)) return 'ymd'
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/.exec(v)
    if (m && Number(m[1]) > 12) return 'dmy'
    if (m && Number(m[2]) > 12) return 'mdy'
  }
  return 'dmy' // UK default
}

/** Parse a statement date (+ optional time) as local time and return an ISO string. */
export function parseStatementDate(dateRaw: string, timeRaw: string | undefined, format: DateFormat): string | null {
  const s = dateRaw.trim()
  let y: number, mo: number, d: number
  let h = 12
  let mi = 0
  let sec = 0
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s)
  if (iso) {
    ;[y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    if (iso[4]) [h, mi, sec] = [Number(iso[4]), Number(iso[5]), Number(iso[6] ?? 0)]
  } else {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s)
    if (!m) return null
    const a = Number(m[1])
    const b = Number(m[2])
    y = Number(m[3])
    if (y < 100) y += 2000
    if (format === 'mdy') [mo, d] = [a, b]
    else [d, mo] = [a, b]
    if (m[4]) [h, mi, sec] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)]
  }
  if (timeRaw) {
    const t = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(timeRaw.trim())
    if (t) [h, mi, sec] = [Number(t[1]), Number(t[2]), Number(t[3] ?? 0)]
  }
  const date = new Date(y, mo - 1, d, h, mi, sec)
  if (Number.isNaN(date.getTime()) || date.getMonth() !== mo - 1 || date.getDate() !== d) return null
  return date.toISOString()
}

const MERCHANT_PREFIXES = [
  /^card payment to /i,
  /^contactless payment to /i,
  /^direct debit payment to /i,
  /^standing order via faster payment to /i,
  /^bill payment via faster payment to /i,
  /^faster payments? (?:receipt|received) (?:ref[^ ]* )?from /i,
  /^faster payment to /i,
  /^bank giro credit ref /i,
  /^transfer (?:to|from) /i,
  /^payment (?:to|from) /i,
]

/** Turn a raw bank description into a readable merchant name. */
export function cleanMerchant(description: string): string {
  let s = description.replace(/\s+/g, ' ').trim()
  for (const re of MERCHANT_PREFIXES) {
    if (re.test(s)) {
      s = s.replace(re, '')
      break
    }
  }
  s = s.split(/,| ref(?:erence)?[ .:]| mandate no| on \d{2}[-/]\d{2}/i)[0].trim()
  if (!s) s = description.trim()
  // Title-case shouty bank text, keep short tokens like "BP"/"EE" upper-case.
  if (s === s.toUpperCase()) {
    s = s
      .toLowerCase()
      .split(' ')
      .map((w) => (w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
      .join(' ')
  }
  return s.slice(0, 120)
}

const MONZO_CATEGORY_HINTS: Record<string, string> = {
  groceries: 'groceries',
  eating_out: 'eating_out',
  'eating out': 'eating_out',
  transport: 'transport',
  shopping: 'shopping',
  bills: 'bills',
  entertainment: 'entertainment',
  holidays: 'travel',
  personal_care: 'health',
  'personal care': 'health',
  transfers: 'transfers',
  savings: 'transfers',
  income: 'other_income',
}

/** 53-bit string hash (cyrb53) — stable ids for rows without a bank id. */
function hash53(str: string) {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const SKIP_STATES = /^(declined|reverted|failed|cancelled|canceled)$/i
const PENDING_STATES = /^(pending)$/i

/** Convert parsed rows into provider transactions for the import pipeline. */
export function buildPreview(
  table: ParsedTable,
  mapping: ColumnMapping,
  source: ImportSource,
  accountId: string,
  accountCurrency: CurrencyCode,
): PreviewRow[] {
  const col = (name?: string) => (name ? table.headers.indexOf(name) : -1)
  const idx = {
    date: col(mapping.date),
    dateFallback: col(mapping.dateFallback),
    time: col(mapping.time),
    merchant: col(mapping.merchant),
    description: col(mapping.description),
    amount: col(mapping.amount),
    moneyIn: col(mapping.moneyIn),
    moneyOut: col(mapping.moneyOut),
    fee: col(mapping.fee),
    currency: col(mapping.currency),
    id: col(mapping.id),
    balance: col(mapping.balance),
    status: col(mapping.status),
    category: col(mapping.category),
  }
  const get = (row: string[], i: number) => (i >= 0 ? (row[i] ?? '').trim() : '')
  const occurrences = new Map<string, number>()

  return table.rows.map((row, i): PreviewRow => {
    const line = i + 2
    const status = get(row, idx.status)
    if (status && SKIP_STATES.test(status)) return { line, ok: false, skipped: true, error: `Skipped (${status.toLowerCase()})` }

    const dateRaw = get(row, idx.date) || get(row, idx.dateFallback)
    const bookedAt = parseStatementDate(dateRaw, get(row, idx.time) || undefined, mapping.dateFormat)
    if (!bookedAt) return { line, ok: false, error: dateRaw ? `Unrecognised date "${dateRaw}"` : 'Missing date' }

    const currency = (get(row, idx.currency) || accountCurrency).toUpperCase()
    if (!/^[A-Z]{3}$/.test(currency)) return { line, ok: false, error: `Unrecognised currency "${currency}"` }
    if (currency !== accountCurrency) return { line, ok: false, skipped: true, error: `Skipped — ${currency} row in a ${accountCurrency} account` }

    let amount: number | null
    if (idx.amount >= 0) {
      amount = parseAmount(get(row, idx.amount), currency)
    } else {
      const inn = parseAmount(get(row, idx.moneyIn), currency) ?? 0
      const out = parseAmount(get(row, idx.moneyOut), currency) ?? 0
      amount = get(row, idx.moneyIn) || get(row, idx.moneyOut) ? Math.abs(inn) - Math.abs(out) : null
    }
    if (amount === null) return { line, ok: false, error: 'Missing or invalid amount' }
    if (mapping.invertAmounts) amount = -amount
    const fee = parseAmount(get(row, idx.fee), currency)
    if (fee) amount -= Math.abs(fee)
    if (amount === 0) return { line, ok: false, skipped: true, error: 'Skipped (zero amount)' }

    const rawDescription = get(row, idx.description)
    const rawMerchant = get(row, idx.merchant) || rawDescription
    if (!rawMerchant) return { line, ok: false, error: 'Missing description' }
    const merchantName = source === 'monzo_csv' || source === 'revolut_csv' ? rawMerchant.slice(0, 120) : cleanMerchant(rawMerchant)
    const description = (source === 'santander_txt' ? rawDescription : rawDescription || rawMerchant).slice(0, 500)

    const balanceMinor = parseAmount(get(row, idx.balance), currency) ?? undefined
    const bankId = get(row, idx.id)
    let providerTxId: string
    if (bankId) {
      providerTxId = `${source}:${bankId}`.slice(0, 200)
    } else {
      // No bank id: fingerprint the row; identical rows on the same day are numbered.
      const fp = `${bookedAt.slice(0, 10)}|${amount}|${description.toLowerCase()}|${balanceMinor ?? ''}`
      const n = (occurrences.get(fp) ?? 0) + 1
      occurrences.set(fp, n)
      providerTxId = `csv:${hash53(fp)}:${n}`
    }

    const hint = MONZO_CATEGORY_HINTS[get(row, idx.category).toLowerCase()]
    return {
      line,
      ok: true,
      balanceMinor,
      tx: {
        accountId,
        providerTxId,
        status: status && PENDING_STATES.test(status) ? 'pending' : 'booked',
        bookedAt,
        amountMinor: amount,
        currency,
        merchantName: merchantName || 'Unknown',
        description,
        categoryHint: hint,
      },
    }
  })
}

/** Read a statement file end to end: decode, detect, parse. */
export function readStatement(text: string) {
  const santander = isSantanderText(text)
  const table = santander ? parseSantanderText(text) : parseCsv(text)
  const source = detectSource(table.headers, santander)
  const mapping = defaultMapping(source, table.headers)
  if (source === 'generic_csv') mapping.dateFormat = guessDateFormat(table.rows.slice(0, 50).map((r) => r[table.headers.indexOf(mapping.date)] ?? ''))
  return { table, source, mapping }
}
