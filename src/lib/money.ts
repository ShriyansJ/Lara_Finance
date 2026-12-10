import type { CurrencyCode } from '@/domain/types'

/**
 * Money helpers. All arithmetic happens on integer minor units; conversion to a
 * decimal only happens at the very edge (formatting / parsing user input).
 */

const exponentCache = new Map<string, number>()

/** Number of minor-unit digits for a currency (GBP → 2, JPY → 0). */
export function currencyExponent(currency: CurrencyCode): number {
  const cached = exponentCache.get(currency)
  if (cached !== undefined) return cached
  let exp = 2
  try {
    exp = new Intl.NumberFormat('en-GB', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  } catch {
    exp = 2
  }
  exponentCache.set(currency, exp)
  return exp
}

const formatterCache = new Map<string, Intl.NumberFormat>()
function formatter(currency: CurrencyCode, compact: boolean, signDisplay: Intl.NumberFormatOptions['signDisplay'], whole = false) {
  const key = `${currency}|${compact}|${signDisplay}|${whole}`
  let f = formatterCache.get(key)
  if (!f) {
    f = new Intl.NumberFormat('en-GB', {
      style: 'currency',
      currency,
      notation: compact ? 'compact' : 'standard',
      ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : compact ? { maximumFractionDigits: 1 } : {}),
      signDisplay,
    })
    formatterCache.set(key, f)
  }
  return f
}

export interface FormatMoneyOptions {
  compact?: boolean
  /** Show a leading + for positive amounts. */
  showPlus?: boolean
  /** Format the absolute value (no sign at all). */
  absolute?: boolean
}

export function formatMoney(amountMinor: number, currency: CurrencyCode = 'GBP', opts: FormatMoneyOptions = {}): string {
  const exp = currencyExponent(currency)
  const value = (opts.absolute ? Math.abs(amountMinor) : amountMinor) / 10 ** exp
  const sign = opts.absolute ? 'never' : opts.showPlus ? 'exceptZero' : 'auto'
  // Short form only shortens thousands ("£1.2K"). Below that, pence are shown in full ("£709.20") or not at all ("£709").
  if (opts.compact && Math.abs(value) < 1000) {
    return formatter(currency, false, sign, Number.isInteger(value)).format(value)
  }
  return formatter(currency, !!opts.compact, sign).format(value)
}

/**
 * Parse a user-entered decimal string ("12.5", "£1,234.56") into minor units
 * without going through floating point.
 */
export function parseMoneyInput(input: string, currency: CurrencyCode = 'GBP'): number | null {
  const exp = currencyExponent(currency)
  const cleaned = input.replace(/[^\d.-]/g, '')
  const match = /^(-)?(\d+)(?:\.(\d*))?$/.exec(cleaned)
  if (!match) return null
  const [, neg, whole, frac = ''] = match
  if (frac.length > exp) return null
  const minor = Number(whole) * 10 ** exp + Number(frac.padEnd(exp, '0') || '0')
  if (!Number.isSafeInteger(minor)) return null
  return neg ? -minor : minor
}

/** Minor units → plain decimal string for CSV export, e.g. -1234 → "-12.34". */
export function minorToDecimalString(amountMinor: number, currency: CurrencyCode = 'GBP'): string {
  const exp = currencyExponent(currency)
  if (exp === 0) return String(amountMinor)
  const neg = amountMinor < 0
  const abs = Math.abs(amountMinor).toString().padStart(exp + 1, '0')
  return `${neg ? '-' : ''}${abs.slice(0, -exp)}.${abs.slice(-exp)}`
}

export function sumMinor(values: Iterable<number>): number {
  let total = 0
  for (const v of values) total += v
  return total
}

/** Integer percentage helper (0–∞), safe for zero denominators. */
export function percent(part: number, whole: number): number {
  if (whole === 0) return 0
  return (part / whole) * 100
}
