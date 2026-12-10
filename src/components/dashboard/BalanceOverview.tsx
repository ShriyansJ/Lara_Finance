import { lazy, Suspense, useMemo, useState } from 'react'
import { ArrowDownRight, ArrowUpRight, ChartColumn, ChartLine, Clock } from 'lucide-react'
import { useFinance } from '@/store/financeStore'
import { pendingOutlook, presetRange, timeSeries, totalBalance, totals, type RangePreset } from '@/domain/finance'
import { useAfterPaint } from '@/hooks/useAfterPaint'
import { derived, hourKey } from '@/lib/derived'
import { pctChange } from '@/lib/stats'
import { BigMoney, Money } from '@/components/common/Money'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

const PRESETS: { value: RangePreset; label: string }[] = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '3m', label: '3m' },
  { value: '6m', label: '6m' },
  { value: '12m', label: '12m' },
]

// The chart library is large: it loads after the numbers are on screen.
const BalanceChart = lazy(() => import('./BalanceChart'))

function Kpi({ label, value, change, goodWhenUp }: { label: string; value: number; change: number | null; goodWhenUp: boolean }) {
  const good = change !== null && (change >= 0 ? goodWhenUp : !goodWhenUp)
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[13px] text-muted-foreground">{label}</span>
      <BigMoney minor={value} className="text-[28px] leading-tight font-bold" />
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        {change === null ? (
          'no earlier data'
        ) : (
          <>
            <span className={cn('inline-flex items-center gap-0.5 font-semibold', good ? 'text-positive' : 'text-negative')}>
              {change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
              {Math.abs(change).toFixed(1)}%
            </span>
            vs previous period
          </>
        )}
      </span>
    </div>
  )
}

export function BalanceOverview() {
  const transactions = useFinance((s) => s.transactions)
  const accounts = useFinance((s) => s.accounts)
  const weekStartsOn = useFinance((s) => s.settings.weekStartsOn)
  const [preset, setPreset] = useState<RangePreset>('6m')
  const [view, setView] = useState<'bars' | 'line'>('bars')
  const painted = useAfterPaint()

  const { data, granularity, cur, prev } = derived([transactions], `balance:${preset}:${weekStartsOn}:${hourKey()}`, () => {
    const { range, granularity } = presetRange(preset)
    const len = range.end.getTime() - range.start.getTime()
    const prevRange = { start: new Date(range.start.getTime() - len - 1), end: new Date(range.start.getTime() - 1) }
    const data = timeSeries(transactions, range, granularity, weekStartsOn).map((p) => ({ ...p, spendingNeg: -p.spending }))
    return { data, granularity, cur: totals(transactions, range), prev: totals(transactions, prevRange) }
  })

  const balance = useMemo(() => totalBalance(accounts), [accounts])
  const pending = derived([transactions, accounts], 'pending', () => pendingOutlook(accounts, transactions))
  return (
    <section className="surface balance-hero grid min-w-0 gap-6 p-6 lg:grid-cols-[minmax(0,1fr)_200px]">
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
              <div>
                <BigMoney minor={balance} className="text-[40px] leading-none font-bold tracking-tight" />
                <p className="mt-2 text-[13px] text-muted-foreground">{pending.count > 0 ? 'Balance now' : 'Balance overview · all accounts in GBP'}</p>
              </div>
              {pending.count > 0 && (
                <div>
                  <BigMoney minor={pending.afterMinor} className="text-2xl leading-none font-semibold" />
                  <p className="mt-2 flex items-center gap-1 text-[13px] text-muted-foreground">
                    <Clock className="size-3.5 shrink-0" /> After pending
                  </p>
                </div>
              )}
            </div>
            {pending.count > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                {pending.count} pending
                {pending.toComeMinor !== 0 && (
                  <>
                    {' · '}
                    <Money minor={pending.toComeMinor} showPlus /> still to come
                  </>
                )}
                {pending.alreadyAppliedMinor !== 0 && (
                  <>
                    {' · '}
                    <Money minor={pending.alreadyAppliedMinor} showPlus /> from Monzo already counted
                  </>
                )}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Select value={preset} onValueChange={(v) => setPreset(v as RangePreset)}>
              <SelectTrigger size="sm" className="h-8 w-[72px] rounded-lg text-xs" aria-label="Period">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {PRESETS.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex rounded-lg border p-0.5">
              {(['bars', 'line'] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={cn('flex size-7 items-center justify-center rounded-md text-muted-foreground', view === v && 'bg-muted text-foreground')}
                  aria-label={v === 'bars' ? 'Bar chart' : 'Line chart'}
                >
                  {v === 'bars' ? <ChartColumn className="size-4" /> : <ChartLine className="size-4" />}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-series-save" /> Saved (line)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-series-income" /> Income (up)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-[3px] bg-series-spend" /> Expenses (down)
          </span>
        </div>
        <div className="h-[260px] min-w-0">
          {painted && (
            <Suspense fallback={null}>
              <BalanceChart data={data} granularity={granularity} preset={preset} view={view} weekStartsOn={weekStartsOn} />
            </Suspense>
          )}
        </div>
      </div>
      <div className="flex flex-col justify-around gap-6 border-t pt-6 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <Kpi label="Total income" value={cur.income} change={pctChange(cur.income, prev.income)} goodWhenUp />
        <Kpi label="Total expenses" value={cur.spending} change={pctChange(cur.spending, prev.spending)} goodWhenUp={false} />
        <Kpi label="Saved" value={cur.net} change={prev.net ? pctChange(cur.net, prev.net) : null} goodWhenUp />
      </div>
    </section>
  )
}
