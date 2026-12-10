import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { format, startOfMonth, subDays, subMonths } from 'date-fns'
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, FileUp, History, MoreHorizontal, Pencil, Plus, RefreshCw, Target, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { useUI } from '@/store/uiStore'
import { useCategoryLookup, useSortedTransactions } from '@/hooks/useFinanceData'
import { budgetProgress, monthRange, spendingByCategory, totals, type DateRange } from '@/domain/finance'
import { derived, hourKey } from '@/lib/derived'
import { toBaseMinor } from '@/lib/fx'
import { pctChange } from '@/lib/stats'
import { formatMoney } from '@/lib/money'
import { BankLogo, BANKS } from '@/components/common/BankLogo'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { BigMoney, Money } from '@/components/common/Money'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useAppName } from '@/lib/appName'

function WidgetHeader({ title, sub, action }: { title: string; sub?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-[17px] font-semibold tracking-tight">{title}</h3>
        {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
      </div>
      {action}
    </div>
  )
}

// ---------------------------------------------------------------------------
// My accounts (card carousel + quick actions)
// ---------------------------------------------------------------------------

export function AccountsWidget() {
  const accounts = useFinance((s) => s.accounts)
  const connections = useFinance((s) => s.connections)
  const syncAll = useFinance((s) => s.syncAll)
  const openImport = useUI((s) => s.openImport)
  const navigate = useNavigate()
  const scroller = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const go = (i: number) => {
    const el = scroller.current
    if (!el) return
    const next = Math.max(0, Math.min(accounts.length - 1, i))
    el.scrollTo({ left: next * (el.clientWidth + 12), behavior: 'smooth' })
    setIndex(next)
  }
  const onScroll = () => {
    const el = scroller.current
    if (el) setIndex(Math.round(el.scrollLeft / (el.clientWidth + 12)))
  }

  const actions = [
    { label: 'Import', icon: FileUp, onClick: () => openImport() },
    { label: 'Add', icon: Plus, onClick: () => navigate('/accounts?add=1') },
    {
      label: 'Sync',
      icon: RefreshCw,
      onClick: async () => {
        if (!connections.length) return toast.info('No banks connected yet', { description: 'You can connect one from the Accounts page.' })
        const r = await syncAll()
        toast.success('Sync finished', { description: `${r.reduce((s, x) => s + x.inserted, 0)} new transactions` })
      },
    },
    { label: 'History', icon: History, onClick: () => navigate('/transactions') },
    { label: 'More', icon: MoreHorizontal, onClick: () => navigate('/accounts') },
  ]

  return (
    <section className="surface flex flex-col gap-5 p-5">
      <WidgetHeader
        title="My accounts"
        sub={accounts.length ? `${Math.min(index + 1, accounts.length)} of ${accounts.length} · quick actions below` : 'Quick actions'}
        action={
          <Button variant="outline" size="sm" className="h-8 rounded-lg" onClick={() => navigate('/accounts?add=1')}>
            <Plus /> Add account
          </Button>
        }
      />
      {accounts.length === 0 ? (
        <button
          onClick={() => navigate('/accounts?add=1')}
          className="flex h-[168px] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed text-sm text-muted-foreground hover:text-foreground"
        >
          <Wallet className="size-5" /> Add your first account
        </button>
      ) : (
        <div className="flex flex-col gap-3">
          {/* One full card per view — scroll, swipe or use the arrows/dots. */}
          <div
            ref={scroller}
            onScroll={onScroll}
            className="flex snap-x snap-mandatory gap-3 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            aria-label="Your accounts"
          >
            {accounts.map((a) => {
              const style = a.type === 'savings' ? 'card-amber' : a.type === 'credit_card' ? 'card-dark' : 'card-cherry'
              const onLight = style === 'card-amber'
              const onCherry = style === 'card-cherry'
              const soft = onLight ? 'text-black/60' : onCherry ? 'text-white/75' : 'text-muted-foreground'
              return (
                <Link
                  key={a.id}
                  to={`/transactions?account=${a.id}`}
                  className={cn('flex h-[168px] w-full shrink-0 snap-center flex-col justify-between rounded-2xl p-5', style, !a.includeInTotals && 'opacity-60')}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn('truncate text-xs font-medium', soft)}>
                      {BANKS[a.bank].name === 'Manual' ? 'Other' : BANKS[a.bank].name} · {a.type === 'savings' ? 'Savings' : a.type === 'credit_card' ? 'Credit card' : a.type === 'cash' ? 'Cash' : 'Current account'}
                    </span>
                    <BankLogo bank={a.bank} size="sm" />
                  </div>
                  <div>
                    <BigMoney minor={a.balanceMinor} currency={a.currency} className={cn('text-[28px] leading-none font-bold', onLight ? '[&_span]:text-black/55' : onCherry && '[&_span]:text-white/70')} />
                    {a.currency !== 'GBP' && (
                      <p className={cn('mt-1 text-[11px]', onLight ? 'text-black/55' : soft)}>
                        ≈ <Money minor={toBaseMinor(a.balanceMinor, a.currency)} />
                      </p>
                    )}
                  </div>
                  <div className={cn('flex items-end justify-between gap-3 text-xs', onLight ? 'text-black/70' : onCherry ? 'text-white/85' : 'text-muted-foreground')}>
                    <span className="truncate font-medium">{a.name}</span>
                    <span className="shrink-0 tabular">{a.mask ? `•••• ${a.mask}` : a.currency}</span>
                  </div>
                </Link>
              )
            })}
          </div>
          {accounts.length > 1 && (
            <div className="flex items-center justify-between">
              <button onClick={() => go(index - 1)} disabled={index === 0} className="flex size-7 items-center justify-center rounded-lg border text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label="Previous account">
                <ChevronLeft className="size-4" />
              </button>
              <div className="flex items-center gap-1.5">
                {accounts.map((a, i) => (
                  <button
                    key={a.id}
                    onClick={() => go(i)}
                    className={cn('h-1.5 rounded-full transition-all', i === index ? 'w-5 bg-primary' : 'w-1.5 bg-muted-foreground/40 hover:bg-muted-foreground')}
                    aria-label={`Show ${a.name}`}
                  />
                ))}
              </div>
              <button onClick={() => go(index + 1)} disabled={index === accounts.length - 1} className="flex size-7 items-center justify-center rounded-lg border text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label="Next account">
                <ChevronRight className="size-4" />
              </button>
            </div>
          )}
        </div>
      )}
      <div className="grid grid-cols-5 gap-2">
        {actions.map((x) => (
          <button key={x.label} onClick={() => void x.onClick()} className="group flex flex-col items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <span className="flex size-11 items-center justify-center rounded-xl border bg-card transition-colors group-hover:border-primary/50 group-hover:bg-accent">
              <x.icon className="size-[18px] text-foreground" />
            </span>
            {x.label}
          </button>
        ))}
      </div>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Transaction history
// ---------------------------------------------------------------------------

export function TransactionHistoryWidget({ className }: { className?: string }) {
  const sorted = useSortedTransactions()
  const lookup = useCategoryLookup()
  const openTx = useUI((s) => s.openTransaction)
  const [days, setDays] = useState('7')
  const list = useMemo(() => {
    const since = subDays(new Date(), Number(days)).toISOString()
    return sorted.filter((t) => t.bookedAt >= since).slice(0, 12)
  }, [sorted, days])

  return (
    <section className={cn('surface flex flex-col gap-4 p-5', className)}>
      <WidgetHeader
        title="Transaction history"
        action={
          <Select value={days} onValueChange={setDays}>
            <SelectTrigger size="sm" className="h-8 w-[70px] rounded-lg text-xs" aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="7">7d</SelectItem>
              <SelectItem value="30">30d</SelectItem>
              <SelectItem value="90">90d</SelectItem>
            </SelectContent>
          </Select>
        }
      />
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>Name</span>
        <span>Amount</span>
      </div>
      {list.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No transactions in the last {days} days.</p>
      ) : (
        <div className="-mx-2 flex flex-col">
          {list.map((t) => {
            const status =
              t.status === 'pending'
                ? { label: 'Pending', cls: 'text-warning' }
                : t.kind === 'refund'
                  ? { label: 'Refund', cls: 'text-positive' }
                  : t.kind === 'transfer'
                    ? { label: 'Transfer', cls: 'text-muted-foreground' }
                    : { label: 'Completed', cls: 'text-positive' }
            return (
              <button key={t.id} onClick={() => openTx(t.id)} className="flex items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-accent">
                <CategoryIcon category={lookup(t.categoryId)} className="size-9 rounded-xl" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{t.merchantName}</span>
                  <span className="block text-[11px] text-muted-foreground">{format(new Date(t.bookedAt), 'd MMM yyyy')}</span>
                </span>
                <span className="text-right">
                  <Money minor={t.amountMinor} currency={t.currency} showPlus={t.amountMinor > 0} className="block text-sm font-semibold" />
                  <span className={cn('block text-[11px]', status.cls)}>{status.label}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
      <Link to="/transactions" className="mt-auto inline-flex items-center gap-1 self-start text-xs font-medium text-muted-foreground hover:text-foreground">
        View all transactions <ChevronRight className="size-3.5" />
      </Link>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Monthly spending limit (sum of monthly budgets)
// ---------------------------------------------------------------------------

export function SpendingLimitWidget() {
  const budgets = useFinance((s) => s.budgets)
  const transactions = useFinance((s) => s.transactions)
  const settings = useFinance((s) => s.settings)
  const navigate = useNavigate()
  const { limit, spent } = derived([transactions, budgets, settings], `spending-limit:${hourKey()}`, () => {
    const now = new Date()
    const monthly = budgets.filter((b) => b.period === 'monthly').map((b) => budgetProgress(b, transactions, now, settings.budgetWarningPercent, settings.weekStartsOn))
    return { limit: monthly.reduce((s, p) => s + p.budget.limitMinor, 0), spent: monthly.reduce((s, p) => s + p.spent, 0) }
  })
  const pct = limit ? Math.min(100, (spent / limit) * 100) : 0
  const over = spent > limit && limit > 0

  return (
    <section className="surface flex flex-col gap-4 p-5">
      <WidgetHeader
        title="Monthly spending limit"
        sub={limit ? `Across ${budgets.filter((b) => b.period === 'monthly').length} monthly budgets · ${format(new Date(), 'MMMM')}` : 'No monthly budgets yet'}
        action={
          <button onClick={() => navigate('/budgets')} className="flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Edit budgets">
            <Pencil className="size-4" />
          </button>
        }
      />
      {limit ? (
        <>
          <div className="h-8 overflow-hidden rounded-lg bg-muted">
            <div className={cn('hatched h-full rounded-lg transition-[width] duration-500', over ? 'bg-negative' : 'bg-primary')} style={{ width: `${Math.max(pct, 2)}%` }} />
          </div>
          <div className="flex justify-between text-xs">
            <Money minor={spent} className="font-semibold" />
            <span className="text-muted-foreground">
              <Money minor={limit} />
            </span>
          </div>
        </>
      ) : (
        <Button variant="outline" size="sm" className="self-start" onClick={() => navigate('/budgets')}>
          <Target /> Set a monthly budget
        </Button>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Insight / tip card (computed from your data)
// ---------------------------------------------------------------------------

function Mosaic() {
  // Decorative block pattern in the accent colours.
  const cells = [
    [0, 0, 1, 2], [0, 1, 2, 1], [1, 2, 0, 1], [2, 1, 1, 0],
  ]
  const fill = ['var(--cherry)', 'var(--amber)', 'var(--tangerine)']
  return (
    <svg viewBox="0 0 88 88" className="size-20 shrink-0 opacity-90" aria-hidden>
      {cells.flatMap((row, r) =>
        row.map((c, i) => (
          <rect key={`${r}-${i}`} x={i * 22 + 1} y={r * 22 + 1} width="20" height="20" rx="3" fill={fill[(c + r) % 3]} opacity={0.25 + ((r + i) % 4) * 0.2} />
        )),
      )}
    </svg>
  )
}

export function InsightWidget() {
  const appName = useAppName()
  const transactions = useFinance((s) => s.transactions)
  const lookup = useCategoryLookup()
  const insight = derived([transactions, lookup], `insight:${hourKey()}:${appName}`, () => {
    const now = new Date()
    const thisMonth = { start: startOfMonth(now), end: now }
    const lastSame = { start: startOfMonth(subMonths(now, 1)), end: subMonths(now, 1) }
    const a = new Map(spendingByCategory(transactions, thisMonth).map((c) => [c.categoryId, c.amount]))
    const b = spendingByCategory(transactions, lastSame)
    const riser = [...a.entries()]
      .map(([id, amt]) => ({ id, amt, delta: amt - (b.find((x) => x.categoryId === id)?.amount ?? 0) }))
      .filter((x) => x.delta > 1000 && !['rent', 'bills'].includes(x.id))
      .sort((x, y) => y.delta - x.delta)[0]
    if (riser) {
      return {
        title: `${lookup(riser.id).name} is up this month`,
        body: `You've spent ${formatMoney(riser.delta)} more on ${lookup(riser.id).name.toLowerCase()} than by this point last month. A budget for it helps keep it in check.`,
      }
    }
    const t = totals(transactions, monthRange(subMonths(now, 1)))
    if (t.income > 0) {
      const rate = Math.round((t.net / t.income) * 100)
      return { title: 'Optimise your budget', body: `Last month you kept ${rate}% of your income. Many people aim for 10–20% — the AI assistant can show where to trim.` }
    }
    return { title: `Get more from ${appName}`, body: 'Import a few months of statements to unlock trends, subscription detection and personalised tips.' }
  })

  return (
    <section className="surface flex items-center gap-4 p-5">
      <div className="min-w-0 flex-1">
        <h3 className="text-[17px] font-semibold tracking-tight">{insight.title}</h3>
        <p className="sensitive mt-1 text-xs leading-relaxed text-muted-foreground">{insight.body}</p>
        <Link to="/assistant" className="mt-3 inline-flex items-center gap-1 text-xs font-medium hover:underline">
          Ask the assistant <ChevronRight className="size-3.5" />
        </Link>
      </div>
      <Mosaic />
    </section>
  )
}

// ---------------------------------------------------------------------------
// Cost analysis (segmented category bar)
// ---------------------------------------------------------------------------

export function CostAnalysisWidget() {
  const transactions = useFinance((s) => s.transactions)
  const lookup = useCategoryLookup()
  const now = useMemo(() => new Date(), [])
  const months = useMemo(() => [0, 1, 2, 3, 4, 5].map((i) => subMonths(now, i)), [now])
  const [idx, setIdx] = useState('0')
  const range: DateRange = useMemo(() => (idx === '0' ? { start: startOfMonth(now), end: now } : monthRange(months[Number(idx)])), [idx, months, now])
  const { cats, total } = derived([transactions], `cost-analysis:${idx}:${hourKey()}`, () => {
    const all = spendingByCategory(transactions, range)
    const total = all.reduce((s, c) => s + c.amount, 0)
    const head = all.slice(0, 6)
    const rest = all.slice(6).reduce((s, c) => s + c.amount, 0)
    return { cats: rest ? [...head, { categoryId: '__rest', amount: rest, count: 0 }] : head, total }
  })

  return (
    <section className="surface flex flex-col gap-4 p-5">
      <WidgetHeader
        title="Cost analysis"
        sub="Spending overview"
        action={
          <Select value={idx} onValueChange={setIdx}>
            <SelectTrigger size="sm" className="h-8 w-[110px] rounded-lg text-xs" aria-label="Month">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              {months.map((m, i) => (
                <SelectItem key={i} value={String(i)}>
                  {format(m, 'MMMM')}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <BigMoney minor={total} className="text-[30px] leading-none font-bold" />
      <div className="flex h-7 gap-[3px] overflow-hidden rounded-md" role="img" aria-label="Spending split by category">
        {total === 0 ? (
          <div className="flex-1 rounded-md bg-muted" />
        ) : (
          cats.map((c) => (
            <div
              key={c.categoryId}
              title={`${c.categoryId === '__rest' ? 'Other categories' : lookup(c.categoryId).name}: ${((c.amount / total) * 100).toFixed(0)}%`}
              className="rounded-[4px]"
              style={{ flexGrow: c.amount, flexBasis: 0, minWidth: 6, backgroundColor: c.categoryId === '__rest' ? 'var(--series-muted)' : lookup(c.categoryId).color }}
            />
          ))
        )}
      </div>
      <ul className="flex flex-col gap-2 text-[13px]">
        {cats.map((c) => (
          <li key={c.categoryId} className="flex items-center gap-2">
            <span className="size-2.5 rounded-[3px]" style={{ backgroundColor: c.categoryId === '__rest' ? 'var(--series-muted)' : lookup(c.categoryId).color }} />
            <span className="flex-1 truncate">{c.categoryId === '__rest' ? 'Other categories' : lookup(c.categoryId).name}</span>
            <span className="tabular text-muted-foreground">{total ? ((c.amount / total) * 100).toFixed(0) : 0}%</span>
          </li>
        ))}
        {cats.length === 0 && <li className="text-muted-foreground">No spending this month yet.</li>}
      </ul>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Financial health (savings-rate gauge)
// ---------------------------------------------------------------------------

function Gauge({ value }: { value: number | null }) {
  // Semicircle split into 5 segments; filled segments show the share of income kept.
  const segments = 5
  const gap = 4 // degrees
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value))
  const r = 80
  const cx = 100
  const cy = 100
  const arc = (a0: number, a1: number) => {
    const p = (a: number) => [cx + r * Math.cos((Math.PI * (180 - a)) / 180), cy - r * Math.sin((Math.PI * (180 - a)) / 180)]
    const [x0, y0] = p(a0)
    const [x1, y1] = p(a1)
    return `M ${x0} ${y0} A ${r} ${r} 0 0 1 ${x1} ${y1}`
  }
  const span = (180 - gap * (segments - 1)) / segments
  const filledDeg = (pct / 100) * 180
  return (
    <svg viewBox="0 0 200 112" className="w-full max-w-[240px]" aria-hidden>
      {Array.from({ length: segments }).map((_, i) => {
        const a0 = i * (span + gap)
        const a1 = a0 + span
        const on = filledDeg > a0
        const end = Math.min(a1, Math.max(a0, filledDeg))
        return (
          <g key={i}>
            <path d={arc(a0, a1)} stroke="var(--muted)" strokeWidth="22" fill="none" strokeLinecap="butt" />
            {on && <path d={arc(a0, end)} stroke={i === 0 ? 'var(--cherry-strong)' : 'var(--cherry)'} strokeWidth="22" fill="none" opacity={0.55 + i * 0.1} />}
          </g>
        )
      })}
    </svg>
  )
}

export function FinancialHealthWidget() {
  const transactions = useFinance((s) => s.transactions)
  const [period, setPeriod] = useState<'30d' | 'month' | 'last'>('last')
  const { t, prev, label } = derived([transactions], `health:${period}:${hourKey()}`, () => {
    const now = new Date()
    const r: DateRange =
      period === '30d' ? { start: subDays(now, 30), end: now } : period === 'month' ? { start: startOfMonth(now), end: now } : monthRange(subMonths(now, 1))
    const len = r.end.getTime() - r.start.getTime()
    const p: DateRange = period === 'last' ? monthRange(subMonths(now, 2)) : { start: new Date(r.start.getTime() - len), end: r.start }
    return { t: totals(transactions, r), prev: totals(transactions, p), label: period === 'last' ? format(r.start, 'MMMM') : period === '30d' ? 'the last 30 days' : 'this month so far' }
  })
  const rate = t.income > 0 ? (t.net / t.income) * 100 : null
  const change = pctChange(t.net, prev.net)

  return (
    <section className="surface flex flex-col gap-3 p-5">
      <WidgetHeader
        title="Financial health"
        sub="Share of income you kept"
        action={
          <Select value={period} onValueChange={(v) => setPeriod(v as typeof period)}>
            <SelectTrigger size="sm" className="h-8 w-[110px] rounded-lg text-xs" aria-label="Period">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end">
              <SelectItem value="last">Last month</SelectItem>
              <SelectItem value="month">This month</SelectItem>
              <SelectItem value="30d">Last 30d</SelectItem>
            </SelectContent>
          </Select>
        }
      />
      <BigMoney minor={t.net} className={cn('text-[30px] leading-none font-bold', t.net < 0 && 'text-negative')} />
      {change !== null && (
        <span className={cn('inline-flex items-center gap-1 text-xs font-semibold', change >= 0 ? 'text-positive' : 'text-negative')}>
          {change >= 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
          {Math.abs(change).toFixed(1)}% <span className="font-normal text-muted-foreground">vs previous period</span>
        </span>
      )}
      <div className="relative mx-auto mt-1 flex w-full justify-center">
        <Gauge value={rate} />
        <div className="absolute inset-x-0 bottom-0 text-center">
          <p className="text-[26px] leading-none font-bold tabular">{rate === null ? '—' : `${Math.round(rate)}%`}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">of income saved</p>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">Based on income and spending in {label}. Transfers between your accounts aren't counted.</p>
    </section>
  )
}

// ---------------------------------------------------------------------------
// Budget tracker (goal-tracker style)
// ---------------------------------------------------------------------------

export function BudgetTrackerWidget() {
  const budgets = useFinance((s) => s.budgets)
  const transactions = useFinance((s) => s.transactions)
  const settings = useFinance((s) => s.settings)
  const lookup = useCategoryLookup()
  const navigate = useNavigate()
  const rows = derived([transactions, budgets, settings], `budget-tracker:${hourKey()}`, () =>
    budgets.map((b) => budgetProgress(b, transactions, new Date(), settings.budgetWarningPercent, settings.weekStartsOn)).sort((a, b) => b.percentUsed - a.percentUsed),
  )
  const groups = [
    { label: 'This month', items: rows.filter((r) => r.budget.period === 'monthly') },
    { label: 'This week', items: rows.filter((r) => r.budget.period === 'weekly') },
  ]
  return (
    <section className="surface flex flex-col gap-4 p-5">
      <WidgetHeader
        title="Budget tracker"
        action={
          <Button variant="outline" size="sm" className="h-8 rounded-lg" onClick={() => navigate('/budgets')}>
            <Plus /> Add budget
          </Button>
        }
      />
      {rows.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Set limits for categories like eating out or shopping and track them here.</p>}
      {groups.map(
        (g) =>
          g.items.length > 0 && (
            <div key={g.label} className="flex flex-col gap-3">
              <p className="text-[11px] text-muted-foreground">{g.label}</p>
              {g.items.slice(0, 4).map((p) => {
                const cat = lookup(p.budget.categoryId)
                const bar = p.state === 'over' ? 'bg-negative' : p.state === 'warning' ? 'bg-amber' : 'cherry-fill bg-primary'
                return (
                  <Link key={p.budget.id} to="/budgets" className="flex items-center gap-3">
                    <CategoryIcon category={cat} className="size-10 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2 text-[13px]">
                        <span className="truncate font-medium">{cat.name}</span>
                        <span className="shrink-0 text-xs">
                          <Money minor={p.spent} className="font-semibold" />
                          <span className="text-muted-foreground"> / <Money minor={p.budget.limitMinor} /></span>
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted">
                        <div className={cn('h-full rounded-full', bar)} style={{ width: `${Math.min(100, Math.max(2, p.percentUsed))}%` }} />
                      </div>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {p.remaining >= 0 ? <>Left to spend <Money minor={p.remaining} /></> : <>Over by <Money minor={-p.remaining} /></>}
                      </p>
                    </div>
                  </Link>
                )
              })}
            </div>
          ),
      )}
    </section>
  )
}
