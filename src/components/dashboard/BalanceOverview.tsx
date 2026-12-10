import { useMemo, useState } from 'react'
import { endOfMonth, endOfWeek, format } from 'date-fns'
import { ArrowDownRight, ArrowUpRight, ChartColumn, ChartLine, Clock } from 'lucide-react'
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useFinance } from '@/store/financeStore'
import { pendingOutlook, presetRange, timeSeries, totalBalance, totals, type RangePreset, type SeriesPoint } from '@/domain/finance'
import { pctChange } from '@/lib/stats'
import { BigMoney, Money } from '@/components/common/Money'
import { AXIS_TICK, GRID_STROKE, TooltipCard, axisMoney } from '@/components/charts/ChartParts'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

const PRESETS: { value: RangePreset; label: string }[] = [
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
  { value: '3m', label: '3m' },
  { value: '6m', label: '6m' },
  { value: '12m', label: '12m' },
]

interface Point extends SeriesPoint {
  spendingNeg: number
}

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

/** Hatched fill patterns for the highlighted column (decorative; colour + direction carry the meaning). */
const patterns = (
  <defs>
    {(['income', 'spend'] as const).map((k) => (
      <pattern key={k} id={`hatch-${k}`} patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(45)">
        <rect width="7" height="7" fill={`var(--series-${k})`} />
        <rect width="2" height="7" fill="rgb(255 255 255 / 0.22)" />
      </pattern>
    ))}
  </defs>
)

export function BalanceOverview() {
  const transactions = useFinance((s) => s.transactions)
  const accounts = useFinance((s) => s.accounts)
  const weekStartsOn = useFinance((s) => s.settings.weekStartsOn)
  const [preset, setPreset] = useState<RangePreset>('6m')
  const [view, setView] = useState<'bars' | 'line'>('bars')
  const [hover, setHover] = useState<number | null>(null)

  const { data, granularity, cur, prev } = useMemo(() => {
    const { range, granularity } = presetRange(preset)
    const len = range.end.getTime() - range.start.getTime()
    const prevRange = { start: new Date(range.start.getTime() - len - 1), end: new Date(range.start.getTime() - 1) }
    const data: Point[] = timeSeries(transactions, range, granularity, weekStartsOn).map((p) => ({ ...p, spendingNeg: -p.spending }))
    return { data, granularity, cur: totals(transactions, range), prev: totals(transactions, prevRange) }
  }, [transactions, preset, weekStartsOn])

  const balance = useMemo(() => totalBalance(accounts), [accounts])
  const pending = useMemo(() => pendingOutlook(accounts, transactions), [accounts, transactions])
  // Highlight the hovered column, or the most recent one with activity.
  const lastActive = data.reduce((found, p, i) => (p.income || p.spending ? i : found), data.length - 1)
  const active = hover ?? lastActive
  const title = (p: Point) =>
    granularity === 'day'
      ? format(p.start, 'EEEE, d MMM yyyy')
      : granularity === 'week'
        ? `${format(p.start, 'd MMM')} – ${format(endOfWeek(p.start, { weekStartsOn }), 'd MMM yyyy')}`
        : format(endOfMonth(p.start), 'MMMM yyyy')
  const xFmt = (label: string, i: number) => (granularity === 'day' && preset === '7d' ? format(data[i]?.start ?? new Date(), 'EEE') : label)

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
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={data}
              stackOffset="sign"
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              barCategoryGap={data.length > 14 ? '18%' : '28%'}
              onMouseMove={(s) => setHover(typeof s?.activeTooltipIndex === 'number' ? s.activeTooltipIndex : null)}
              onMouseLeave={() => setHover(null)}
            >
              {patterns}
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="4 6" />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={xFmt} interval="preserveStartEnd" minTickGap={14} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={56} />
              <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.35} />
              <Tooltip
                cursor={{ fill: 'var(--foreground)', opacity: 0.04, radius: 10 }}
                content={({ active: a, payload }) => {
                  if (!a || !payload?.length) return null
                  const p = payload[0].payload as Point
                  return (
                    <TooltipCard
                      title={title(p)}
                      rows={[
                        { label: 'Saved', value: p.net, color: 'var(--series-save)' },
                        { label: 'Income', value: p.income, color: 'var(--series-income)' },
                        { label: 'Expenses', value: p.spending, color: 'var(--series-spend)' },
                      ]}
                    />
                  )
                }}
              />
              {view === 'bars' && (
                <Bar dataKey="income" stackId="flow" radius={[8, 8, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                  {data.map((p, i) => (
                    <Cell key={p.key} fill={i === active ? 'url(#hatch-income)' : 'var(--series-income)'} fillOpacity={i === active ? 1 : 0.5} />
                  ))}
                </Bar>
              )}
              {view === 'bars' && (
                <Bar dataKey="spendingNeg" stackId="flow" radius={[0, 0, 8, 8]} maxBarSize={44} isAnimationActive={false}>
                  {data.map((p, i) => (
                    <Cell key={p.key} fill={i === active ? 'url(#hatch-spend)' : 'var(--series-spend)'} fillOpacity={i === active ? 1 : 0.5} />
                  ))}
                </Bar>
              )}
              {view === 'line' && <Line type="monotone" dataKey="income" stroke="var(--series-income)" strokeWidth={2} dot={false} isAnimationActive={false} />}
              {view === 'line' && <Line type="monotone" dataKey="spendingNeg" stroke="var(--series-spend)" strokeWidth={2} dot={false} isAnimationActive={false} />}
              <Line type="monotone" dataKey="net" stroke="var(--series-save)" strokeWidth={2} dot={{ r: 2.5, strokeWidth: 0, fill: 'var(--series-save)' }} activeDot={{ r: 4, stroke: 'var(--card)', strokeWidth: 2 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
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
