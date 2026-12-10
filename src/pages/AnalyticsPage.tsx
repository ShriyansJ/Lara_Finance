import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  differenceInCalendarDays,
  endOfDay,
  endOfMonth,
  format,
  startOfDay,
  startOfMonth,
  startOfYear,
  subMonths,
  subWeeks,
} from 'date-fns'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChartNoAxesCombined, FileUp, PiggyBank, Percent, Scale, TrendingDown } from 'lucide-react'
import { useFinance } from '@/store/financeStore'
import { useCategoryLookup } from '@/hooks/useFinanceData'
import { useUI } from '@/store/uiStore'
import {
  daysInRange,
  inRange,
  spendingByCategory,
  spendingByMerchant,
  timeSeries,
  totals,
  type DateRange,
  type SeriesPoint,
} from '@/domain/finance'
import { EmptyState, PageContainer, PageHeader } from '@/components/common/Page'
import { Button } from '@/components/ui/button'
import { StatusBanner } from '@/components/common/StatusBanner'
import { Money } from '@/components/common/Money'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { StatCard } from '@/components/common/StatCard'
import { AXIS_TICK, GRID_STROKE, LegendDot, TooltipCard, axisMoney } from '@/components/charts/ChartParts'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAfterPaint } from '@/hooks/useAfterPaint'
import { derived, hourKey } from '@/lib/derived'
import { pctChange } from '@/lib/stats'
import { cn } from '@/lib/utils'

type Preset = 'month' | 'last_month' | '3m' | '6m' | '12m' | 'ytd' | 'custom'

function rangeFor(p: Preset, from: string, to: string, now: Date): DateRange {
  switch (p) {
    case 'month':
      return { start: startOfMonth(now), end: now }
    case 'last_month':
      return { start: startOfMonth(subMonths(now, 1)), end: endOfMonth(subMonths(now, 1)) }
    case '3m':
      return { start: startOfMonth(subMonths(now, 2)), end: now }
    case '6m':
      return { start: startOfMonth(subMonths(now, 5)), end: now }
    case '12m':
      return { start: startOfMonth(subMonths(now, 11)), end: now }
    case 'ytd':
      return { start: startOfYear(now), end: now }
    case 'custom':
      return { start: from ? startOfDay(new Date(from)) : startOfMonth(subMonths(now, 2)), end: to ? endOfDay(new Date(to)) : now }
  }
}

function previousRange(r: DateRange): DateRange {
  const len = r.end.getTime() - r.start.getTime()
  return { start: new Date(r.start.getTime() - len - 1), end: new Date(r.start.getTime() - 1) }
}

export function AnalyticsPage() {
  const transactions = useFinance((s) => s.transactions)
  const weekStartsOn = useFinance((s) => s.settings.weekStartsOn)
  const lookup = useCategoryLookup()
  const openTx = useUI((s) => s.openTransaction)
  const openImport = useUI((s) => s.openImport)
  const now = useMemo(() => new Date(), [])
  const painted = useAfterPaint()
  const [preset, setPreset] = useState<Preset>('6m')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [breakdown, setBreakdown] = useState<'category' | 'merchant'>('category')

  const range = useMemo(() => rangeFor(preset, from, to, now), [preset, from, to, now])
  const prev = useMemo(() => previousRange(range), [range])

  const data = derived([transactions], `analytics:${preset}:${from}:${to}:${weekStartsOn}:${hourKey()}`, () => {
    const t = totals(transactions, range)
    const p = totals(transactions, prev)
    const days = daysInRange(range)
    const months = Math.max(1, days / 30.44)
    const monthly = timeSeries(transactions, { start: startOfMonth(range.start), end: range.end }, 'month', weekStartsOn)
    const weeklyRange = days < 56 ? { start: startOfDay(subWeeks(range.end, 8)), end: range.end } : range
    const weekly = timeSeries(transactions, weeklyRange, 'week', weekStartsOn)
    const cats = spendingByCategory(transactions, range)
    const prevCats = new Map(spendingByCategory(transactions, prev).map((c) => [c.categoryId, c.amount]))
    const merchants = spendingByMerchant(transactions, range)
    const biggest = transactions
      .filter((x) => inRange(x, range) && x.kind === 'expense' && !x.excluded)
      .sort((a, b) => a.baseAmountMinor - b.baseAmountMinor)
      .slice(0, 8)
    return { t, p, days, months, monthly, weekly, cats, prevCats, merchants, biggest }
  })

  // Month-by-month comparison (independent of the selected range): this month vs last month vs 3-month average
  const comparison = derived([transactions], `analytics-months:${hourKey()}`, () => {
    const cur = { start: startOfMonth(now), end: now }
    const last = { start: startOfMonth(subMonths(now, 1)), end: endOfMonth(subMonths(now, 1)) }
    const three = { start: startOfMonth(subMonths(now, 3)), end: endOfMonth(subMonths(now, 1)) }
    const a = new Map(spendingByCategory(transactions, cur).map((c) => [c.categoryId, c.amount]))
    const b = new Map(spendingByCategory(transactions, last).map((c) => [c.categoryId, c.amount]))
    const c = new Map(spendingByCategory(transactions, three).map((x) => [x.categoryId, Math.round(x.amount / 3)]))
    const ids = [...new Set([...a.keys(), ...b.keys(), ...c.keys()])]
    return ids
      .map((id) => ({ id, cur: a.get(id) ?? 0, last: b.get(id) ?? 0, avg: c.get(id) ?? 0 }))
      .sort((x, y) => y.last + y.cur - (x.last + x.cur))
  })

  const yearly = derived([transactions], 'analytics-years', () => {
    const years = new Map<number, { spending: number; income: number }>()
    for (const tx of transactions) {
      const y = new Date(tx.bookedAt).getFullYear()
      const entry = years.get(y) ?? { spending: 0, income: 0 }
      const t = totals([tx])
      entry.spending += t.spending
      entry.income += t.income
      years.set(y, entry)
    }
    return [...years.entries()].sort((a, b) => b[0] - a[0])
  })

  const savingsRate = data.t.income > 0 ? Math.round((data.t.net / data.t.income) * 100) : null
  const rangeLabel = `${format(range.start, 'd MMM yyyy')} – ${format(range.end, 'd MMM yyyy')}`
  const breakdownRows: { key: string; label: string | null; categoryId: string; amount: number; count: number; isCat: boolean }[] =
    breakdown === 'category'
      ? data.cats.map((c) => ({ key: c.categoryId, label: null, categoryId: c.categoryId, amount: c.amount, count: c.count, isCat: true }))
      : data.merchants.map((m) => ({ key: m.merchant, label: m.merchant, categoryId: m.categoryId, amount: m.amount, count: m.count, isCat: false }))
  const maxBreakdown = Math.max(1, ...breakdownRows.map((r) => r.amount))

  if (transactions.length === 0) {
    return (
      <PageContainer>
        <PageHeader title="Analytics" description="Trends, comparisons and breakdowns of your money" />
        <div className="surface">
          <EmptyState
            icon={ChartNoAxesCombined}
            title="Nothing to analyse yet"
            description="Import a bank statement or add transactions and your spending trends, category breakdowns and comparisons appear here."
            action={
              <Button onClick={() => openImport()}>
                <FileUp /> Import a statement
              </Button>
            }
          />
        </div>
      </PageContainer>
    )
  }

  return (
    <PageContainer>
      <PageHeader
        title="Analytics"
        description={rangeLabel}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {preset === 'custom' && (
              <>
                <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-[140px]" aria-label="From date" />
                <span className="text-xs text-muted-foreground">to</span>
                <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-[140px]" aria-label="To date" />
              </>
            )}
            <Select value={preset} onValueChange={(v) => setPreset(v as Preset)}>
              <SelectTrigger size="sm" className="w-[170px]">
                <CalendarDays className="size-3.5" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="month">This month</SelectItem>
                <SelectItem value="last_month">Last month</SelectItem>
                <SelectItem value="3m">Last 3 months</SelectItem>
                <SelectItem value="6m">Last 6 months</SelectItem>
                <SelectItem value="12m">Last 12 months</SelectItem>
                <SelectItem value="ytd">Year to date</SelectItem>
                <SelectItem value="custom">Custom range…</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      />
      <StatusBanner />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        <StatCard label="Spending" value={data.t.spending} icon={ArrowUpRight} tone="negative" change={pctChange(data.t.spending, data.p.spending)} increaseIsGood={false} footnote="vs previous period" />
        <StatCard label="Income" value={data.t.income} icon={ArrowDownLeft} tone="positive" change={pctChange(data.t.income, data.p.income)} footnote="vs previous period" />
        <StatCard label="Saved" value={data.t.net} icon={PiggyBank} footnote="Income − spending" />
        <div className="surface flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium text-muted-foreground">Savings rate</span>
            <span className="flex size-7 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Percent className="size-3.5" />
            </span>
          </div>
          <span className="text-2xl font-semibold tabular">{savingsRate === null ? '—' : `${savingsRate}%`}</span>
          <span className="text-xs text-muted-foreground">of income kept</span>
        </div>
        <StatCard label="Avg daily spend" value={Math.round(data.t.spending / data.days)} icon={TrendingDown} footnote={`over ${data.days} days`} />
        <StatCard label="Avg monthly spend" value={Math.round(data.t.spending / data.months)} icon={Scale} footnote="incl. rent & bills" />
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Income vs spending</CardTitle>
            <CardDescription>Monthly · transfers excluded</CardDescription>
            <CardAction className="flex gap-3 pt-1">
              <LegendDot color="var(--series-income)" label="Income" />
              <LegendDot color="var(--series-spend)" label="Spending" />
            </CardAction>
          </CardHeader>
          <CardContent className="h-[260px] pl-1">
            {painted && <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.monthly} barGap={2} barCategoryGap="24%" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={52} />
                <Tooltip
                  cursor={{ fill: 'var(--accent)', opacity: 0.5 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null
                    const p = payload[0].payload as SeriesPoint
                    return (
                      <TooltipCard
                        title={format(p.start, 'MMMM yyyy')}
                        rows={[
                          { label: 'Income', value: p.income, color: 'var(--series-income)' },
                          { label: 'Spending', value: p.spending, color: 'var(--series-spend)' },
                        ]}
                        footer={<>Net <span className={cn('sensitive tabular font-medium', p.net >= 0 ? 'text-positive' : 'text-negative')}>{axisMoney(p.net)}</span></>}
                      />
                    )
                  }}
                />
                <Bar isAnimationActive={false} dataKey="income" fill="var(--series-income)" radius={[4, 4, 0, 0]} maxBarSize={22} />
                <Bar isAnimationActive={false} dataKey="spending" fill="var(--series-spend)" radius={[4, 4, 0, 0]} maxBarSize={22} />
              </BarChart>
            </ResponsiveContainer>}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Net cash flow</CardTitle>
            <CardDescription>What was left each month (savings)</CardDescription>
          </CardHeader>
          <CardContent className="h-[260px] pl-1">
            {painted && <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.monthly} barCategoryGap="30%" margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} />
                <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={52} />
                <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
                <Tooltip
                  cursor={{ fill: 'var(--accent)', opacity: 0.5 }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null
                    const p = payload[0].payload as SeriesPoint
                    return <TooltipCard title={format(p.start, 'MMMM yyyy')} rows={[{ label: p.net >= 0 ? 'Saved' : 'Overspent', value: p.net }]} />
                  }}
                />
                <Bar isAnimationActive={false} dataKey="net" radius={4} maxBarSize={30}>
                  {data.monthly.map((p) => (
                    <Cell key={p.key} fill={p.net >= 0 ? 'var(--series-income)' : 'var(--negative)'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>}
          </CardContent>
        </Card>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Where your money went</CardTitle>
            <CardDescription>{breakdown === 'category' ? 'Change vs the previous equal-length period' : 'Top merchants by total spend'}</CardDescription>
            <CardAction>
              <Tabs value={breakdown} onValueChange={(v) => setBreakdown(v as 'category' | 'merchant')}>
                <TabsList className="h-8">
                  <TabsTrigger value="category" className="text-xs">Categories</TabsTrigger>
                  <TabsTrigger value="merchant" className="text-xs">Merchants</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardAction>
          </CardHeader>
          <CardContent className="flex flex-col gap-1">
            {breakdownRows.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">No spending in this period.</p>}
            {breakdownRows.slice(0, 10).map((row) => {
              const { isCat, categoryId: catId } = row
              const cat = lookup(catId)
              const label = row.label ?? cat.name
              const change = isCat ? pctChange(row.amount, data.prevCats.get(catId) ?? 0) : null
              return (
                <Link
                  key={row.key}
                  to={isCat ? `/transactions?category=${catId}` : '/transactions'}
                  className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2 hover:bg-accent/60"
                >
                  <CategoryIcon category={cat} size="sm" />
                  <div className="min-w-0">
                    <div className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">{label}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {row.count} payment{row.count === 1 ? '' : 's'}
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(row.amount / maxBreakdown) * 100}%`, backgroundColor: cat.color }} />
                    </div>
                  </div>
                  <div className="flex w-28 flex-col items-end">
                    <Money minor={row.amount} className="text-sm font-medium" />
                    {change !== null && (
                      <span className={cn('text-[11px] tabular', change > 0 ? 'text-negative' : 'text-positive')}>
                        {change > 0 ? '▲' : '▼'} {Math.abs(Math.round(change))}%
                      </span>
                    )}
                  </div>
                </Link>
              )
            })}
          </CardContent>
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Weekly spending trend</CardTitle>
              <CardDescription>Spending per week</CardDescription>
            </CardHeader>
            <CardContent className="h-[200px] pl-1">
              {painted && <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={data.weekly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="weekFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--series-spend)" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="var(--series-spend)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                  <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={24} />
                  <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={52} />
                  <Tooltip
                    cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null
                      const p = payload[0].payload as SeriesPoint
                      return <TooltipCard title={`Week of ${format(p.start, 'd MMM yyyy')}`} rows={[{ label: 'Spent', value: p.spending, color: 'var(--series-spend)' }]} />
                    }}
                  />
                  <Area
                    isAnimationActive={false}
                    type="monotone"
                    dataKey="spending"
                    stroke="var(--series-spend)"
                    strokeWidth={2}
                    fill="url(#weekFill)"
                    activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }}
                  />
                </AreaChart>
              </ResponsiveContainer>}
            </CardContent>
          </Card>

          <Card className="min-w-0 gap-3">
            <CardHeader>
              <CardTitle>Biggest purchases</CardTitle>
              <CardDescription>Largest single expenses in this period</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col px-3">
              {data.biggest.map((t) => (
                <button key={t.id} onClick={() => openTx(t.id)} className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-accent/60">
                  <CategoryIcon category={lookup(t.categoryId)} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm">{t.merchantName}</span>
                  <span className="text-xs text-muted-foreground">{format(new Date(t.bookedAt), 'd MMM')}</span>
                  <Money minor={-t.baseAmountMinor} className="w-20 text-right text-sm font-medium" />
                </button>
              ))}
              {!data.biggest.length && <p className="py-4 text-center text-sm text-muted-foreground">No purchases in this period.</p>}
            </CardContent>
          </Card>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="min-w-0 gap-3">
          <CardHeader>
            <CardTitle>Monthly comparison</CardTitle>
            <CardDescription>
              {format(now, 'MMMM')} so far vs {format(subMonths(now, 1), 'MMMM')} vs your 3-month average
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto px-3">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="text-left text-[11px] tracking-wide text-muted-foreground uppercase">
                  <th className="px-2 py-2 font-medium">Category</th>
                  <th className="px-2 py-2 text-right font-medium">{format(now, 'MMM')} (so far)</th>
                  <th className="px-2 py-2 text-right font-medium">{format(subMonths(now, 1), 'MMM')}</th>
                  <th className="px-2 py-2 text-right font-medium">3-mo avg</th>
                  <th className="px-2 py-2 text-right font-medium">vs avg</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {comparison.map((r) => {
                  const cat = lookup(r.id)
                  const vs = pctChange(r.last, r.avg)
                  return (
                    <tr key={r.id}>
                      <td className="px-2 py-2">
                        <span className="flex items-center gap-2">
                          <span className="size-2 rounded-full" style={{ backgroundColor: cat.color }} />
                          {cat.name}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right"><Money minor={r.cur} /></td>
                      <td className="px-2 py-2 text-right"><Money minor={r.last} /></td>
                      <td className="px-2 py-2 text-right text-muted-foreground"><Money minor={r.avg} /></td>
                      <td className={cn('px-2 py-2 text-right text-xs tabular', vs === null ? 'text-muted-foreground' : vs > 10 ? 'text-negative' : vs < -10 ? 'text-positive' : 'text-muted-foreground')}>
                        {vs === null ? '—' : `${vs > 0 ? '+' : ''}${Math.round(vs)}%`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <p className="px-2 pt-2 text-[11px] text-muted-foreground">“vs avg” compares last month with the 3 months before this one.</p>
          </CardContent>
        </Card>

        <Card className="min-w-0 gap-3">
          <CardHeader>
            <CardTitle>Yearly totals</CardTitle>
            <CardDescription>All recorded history</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {yearly.map(([year, v]) => (
              <div key={year} className="rounded-lg border p-3">
                <div className="flex items-center justify-between">
                  <span className="font-medium">{year}</span>
                  <span className="text-xs text-muted-foreground">
                    {year === now.getFullYear() ? `${differenceInCalendarDays(now, startOfYear(now)) + 1} days so far` : 'Full year in data'}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <p className="text-[11px] text-muted-foreground">Spent</p>
                    <Money minor={v.spending} className="font-medium" />
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Income</p>
                    <Money minor={v.income} className="font-medium" />
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Saved</p>
                    <Money minor={v.income - v.spending} className={cn('font-medium', v.income - v.spending < 0 && 'text-negative')} />
                  </div>
                </div>
              </div>
            ))}
            <p className="text-[11px] text-muted-foreground">Years only include transactions that have been imported, so the earliest year may be partial.</p>
          </CardContent>
        </Card>
      </section>
    </PageContainer>
  )
}
