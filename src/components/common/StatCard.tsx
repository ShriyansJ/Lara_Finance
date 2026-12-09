import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BigMoney } from './Money'

interface StatCardProps {
  label: string
  value: number
  icon: LucideIcon
  tone?: 'default' | 'positive' | 'negative' | 'brand'
  /** Percentage change vs. comparison period. */
  change?: number | null
  /** true when an increase is good (income), false when it is bad (spending). */
  increaseIsGood?: boolean
  footnote?: ReactNode
  className?: string
}

export function StatCard({ label, value, icon: Icon, tone = 'default', change, increaseIsGood = true, footnote, className }: StatCardProps) {
  const toneClass = {
    default: 'text-muted-foreground bg-muted',
    positive: 'text-positive bg-positive/12',
    negative: 'text-negative bg-negative/12',
    brand: 'text-primary-foreground bg-primary',
  }[tone]
  const good = change != null && (change >= 0 ? increaseIsGood : !increaseIsGood)
  return (
    <div className={cn('surface flex min-w-0 flex-col gap-3 p-5', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[13px] text-muted-foreground">{label}</span>
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-xl', toneClass)}>
          <Icon className="size-4" />
        </span>
      </div>
      <BigMoney minor={value} className={cn('text-[28px] leading-none font-bold', value < 0 && 'text-negative')} />
      <div className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
        {change != null && Number.isFinite(change) && (
          <span className={cn('inline-flex items-center gap-0.5 font-semibold', good ? 'text-positive' : 'text-negative')}>
            {change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
            {Math.abs(change).toFixed(1)}%
          </span>
        )}
        {footnote && <span className="truncate">{footnote}</span>}
      </div>
    </div>
  )
}
