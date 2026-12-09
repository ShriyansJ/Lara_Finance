import type { CurrencyCode } from '@/domain/types'

/**
 * Currency conversion to the base currency (GBP).
 *
 * Phase 1 uses a small table of INDICATIVE rates so multi-currency Revolut
 * accounts can be shown in GBP totals. From Phase 2 the backend stores a daily
 * reference rate per transaction date and the converted amount is persisted on
 * each transaction (`baseAmountMinor`) so history never changes retroactively.
 *
 * Rates are expressed as "1 unit of currency = N GBP" and kept as rational
 * numbers (numerator / 1_000_000) so conversion stays in integer maths.
 */
const RATE_MICRO_GBP: Record<string, number> = {
  GBP: 1_000_000,
  EUR: 850_000,
  USD: 760_000,
  CHF: 900_000,
  JPY: 5_100,
  PLN: 198_000,
}

export const FX_RATES_ARE_INDICATIVE = true

export function isSupportedCurrency(currency: CurrencyCode) {
  return currency in RATE_MICRO_GBP
}

/**
 * Convert minor units of `from` into minor units of GBP, rounding half away from zero.
 * Both currencies here are 2-dp except JPY (0-dp), handled via exponent difference.
 */
export function toBaseMinor(amountMinor: number, from: CurrencyCode, base: CurrencyCode = 'GBP'): number {
  if (from === base) return amountMinor
  const fromRate = RATE_MICRO_GBP[from]
  const baseRate = RATE_MICRO_GBP[base]
  if (!fromRate || !baseRate) return amountMinor
  const fromExp = from === 'JPY' ? 0 : 2
  const baseExp = base === 'JPY' ? 0 : 2
  const scaled = (amountMinor * fromRate * 10 ** baseExp) / (baseRate * 10 ** fromExp)
  return Math.sign(scaled) * Math.round(Math.abs(scaled))
}
