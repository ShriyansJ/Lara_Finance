import { cn } from '@/lib/utils'
import { formatMoney } from '@/lib/money'
import type { CurrencyCode } from '@/domain/types'

interface MoneyProps {
  minor: number
  currency?: CurrencyCode
  /** Colour positive amounts green (incoming money). */
  colorize?: boolean
  showPlus?: boolean
  compact?: boolean
  absolute?: boolean
  className?: string
}

export function Money({ minor, currency = 'GBP', colorize, showPlus, compact, absolute, className }: MoneyProps) {
  const text = formatMoney(minor, currency, { compact, showPlus: showPlus ?? colorize, absolute })
  return (
    <span className={cn('sensitive tabular whitespace-nowrap', colorize && minor > 0 && 'text-positive', className)}>{text}</span>
  )
}

/** Large figure with smaller pence, e.g. £1,284.37 */
export function BigMoney({ minor, currency = 'GBP', className }: { minor: number; currency?: CurrencyCode; className?: string }) {
  const text = formatMoney(minor, currency)
  const dot = text.lastIndexOf('.')
  if (dot < 0) return <span className={cn('sensitive tabular', className)}>{text}</span>
  return (
    <span className={cn('sensitive tabular tracking-tight', className)}>
      {text.slice(0, dot)}
      <span className="text-[0.62em] font-medium text-muted-foreground">{text.slice(dot)}</span>
    </span>
  )
}
