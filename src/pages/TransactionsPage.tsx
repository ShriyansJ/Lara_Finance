import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { hasSmartParts, matchesSearch, parseSearch } from '@/domain/search'
import { addDays, endOfDay, format, isToday, isYesterday, startOfDay, startOfMonth, startOfYear, subDays, subMonths } from 'date-fns'
import { ArrowDownUp, CalendarDays, ChevronRight, ChevronsDownUp, ChevronsUpDown, CircleAlert, Download, FileUp, FilterX, Plus, ReceiptText, Search } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { useUI } from '@/store/uiStore'
import { useSortedTransactions } from '@/hooks/useFinanceData'
import { totals, type DateRange } from '@/domain/finance'
import type { Transaction, TransactionKind } from '@/domain/types'
import { transactionsToCsv, downloadFile } from '@/lib/csv'
import { derived } from '@/lib/derived'
import { PageContainer, PageHeader, EmptyState } from '@/components/common/Page'
import { StatusBanner } from '@/components/common/StatusBanner'
import { Money } from '@/components/common/Money'
import { BankLogo, BANKS } from '@/components/common/BankLogo'
import { TransactionRow } from '@/components/transactions/TransactionRow'
import { CategorySelect } from '@/components/transactions/CategorySelect'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

type DatePreset = 'all' | '7d' | '30d' | 'month' | 'last_month' | '3m' | 'year' | 'custom'
type SortKey = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'
type TypeFilter = 'all' | TransactionKind

/** Rows (or days) drawn at first; more are added as you scroll towards the end. */
const PAGE = 40
const DAY_PAGE = 24
/** Fewer days at a time when they're all open, because each one is many rows. */
const OPEN_DAY_PAGE = 8

function presetToRange(p: DatePreset, from: string, to: string): DateRange | null {
  const now = new Date()
  switch (p) {
    case 'all':
      return null
    case '7d':
      return { start: startOfDay(subDays(now, 6)), end: endOfDay(now) }
    case '30d':
      return { start: startOfDay(subDays(now, 29)), end: endOfDay(now) }
    case 'month':
      return { start: startOfMonth(now), end: endOfDay(now) }
    case 'last_month': {
      const s = startOfMonth(subMonths(now, 1))
      return { start: s, end: new Date(startOfMonth(now).getTime() - 1) }
    }
    case '3m':
      return { start: startOfDay(subMonths(now, 3)), end: endOfDay(now) }
    case 'year':
      return { start: startOfYear(now), end: endOfDay(now) }
    case 'custom': {
      const start = from ? startOfDay(new Date(from)) : new Date(0)
      const end = to ? endOfDay(new Date(to)) : endOfDay(now)
      return { start, end }
    }
  }
}

function dayLabel(d: Date) {
  if (isToday(d)) return 'Today'
  if (isYesterday(d)) return 'Yesterday'
  return format(d, 'EEEE d MMMM yyyy')
}

export function TransactionsPage() {
  const [params, setParams] = useSearchParams()
  const sorted = useSortedTransactions()
  const accounts = useFinance((s) => s.accounts)
  const categories = useFinance((s) => s.categories)
  const setAddOpen = useUI((s) => s.setAddTransactionOpen)
  const openImport = useUI((s) => s.openImport)

  const [search, setSearch] = useState(params.get('q') ?? '')
  const deferredSearch = useDeferredValue(search)
  const [type, setType] = useState<TypeFilter>('all')
  const [datePreset, setDatePreset] = useState<DatePreset>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState<SortKey>('date_desc')
  const [reviewOnly, setReviewOnly] = useState(params.get('review') === '1')
  // Follow links from the top-bar search and the sidebar ("Needs review").
  const qParam = params.get('q')
  const reviewParam = params.get('review')
  useEffect(() => {
    if (qParam !== null) setSearch(qParam)
  }, [qParam])
  useEffect(() => {
    setReviewOnly(reviewParam === '1')
  }, [reviewParam])
  const [limit, setLimit] = useState(PAGE)
  const [dayLimit, setDayLimit] = useState(DAY_PAGE)
  const [openDays, setOpenDays] = useState<Set<string>>(() => new Set())
  const [allOpen, setAllOpen] = useState(false)
  const resetPaging = () => {
    setLimit(PAGE)
    setDayLimit(allOpen ? OPEN_DAY_PAGE : DAY_PAGE)
  }

  const category = params.get('category') ?? 'all'
  const account = params.get('account') ?? 'all'
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value === 'all') next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
    resetPaging()
  }

  const weekStartsOn = useFinance((s) => s.settings.weekStartsOn)
  // "tesco over £20", "eating out last month": amounts, dates, categories… are understood; the rest are words.
  const parsed = useMemo(() => parseSearch(deferredSearch, { categories, weekStartsOn }), [deferredSearch, categories, weekStartsOn])

  const filtered = useMemo(() => {
    const range = presetToRange(datePreset, from, to)
    const bankFilter = account.startsWith('bank:') ? account.slice(5) : null
    const accountBank = new Map(accounts.map((a) => [a.id, a.bank]))
    let list = sorted.filter((t) => {
      if (type !== 'all' && t.kind !== type) return false
      if (category !== 'all' && t.categoryId !== category) return false
      if (bankFilter) {
        if (accountBank.get(t.accountId) !== bankFilter) return false
      } else if (account !== 'all' && t.accountId !== account) return false
      if (reviewOnly && !t.needsReview) return false
      if (range) {
        const d = new Date(t.bookedAt)
        if (d < range.start || d > range.end) return false
      }
      if (!matchesSearch(t, parsed, (id) => accountBank.get(id))) return false
      return true
    })
    if (sort !== 'date_desc') {
      list = [...list].sort((a, b) => {
        if (sort === 'date_asc') return a.bookedAt.localeCompare(b.bookedAt)
        const diff = Math.abs(b.baseAmountMinor) - Math.abs(a.baseAmountMinor)
        return sort === 'amount_desc' ? diff : -diff
      })
    }
    return list
  }, [sorted, type, category, account, reviewOnly, datePreset, from, to, parsed, sort, accounts])

  const summary = derived([filtered], 'totals', () => totals(filtered))
  const reviewCount = derived([sorted], 'review-count', () => sorted.filter((t) => t.needsReview).length)
  const visible = useMemo(() => filtered.slice(0, limit), [filtered, limit])

  // One collapsible row per day (date sorts only). Paged by days, not transactions.
  const groups = useMemo(() => {
    if (sort !== 'date_desc' && sort !== 'date_asc') return null
    const out: { key: string; date: Date; items: Transaction[]; net: number }[] = []
    let g: (typeof out)[number] | undefined
    let start = 0
    let end = 0
    for (const t of filtered) {
      const at = Date.parse(t.bookedAt)
      // Most transactions are on the same day as the one before: only work out the date when the day changes.
      if (!g || at < start || at >= end) {
        const date = startOfDay(at)
        start = date.getTime()
        end = addDays(date, 1).getTime()
        g = { key: format(date, 'yyyy-MM-dd'), date, items: [], net: 0 }
        out.push(g)
      }
      g.items.push(t)
      if (t.kind !== 'transfer' && !t.excluded) g.net += t.baseAmountMinor
    }
    return out
  }, [filtered, sort])
  const visibleGroups = groups?.slice(0, dayLimit) ?? []
  // allOpen sets the default; openDays holds the days you flipped from that default.
  const isOpen = (key: string) => allOpen !== openDays.has(key)
  const everyOpen = allOpen && openDays.size === 0
  const toggleDay = (key: string) =>
    setOpenDays((cur) => {
      const next = new Set(cur)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const setAll = (open: boolean) => {
    setAllOpen(open)
    setOpenDays(new Set())
    setDayLimit(open ? OPEN_DAY_PAGE : DAY_PAGE)
  }

  const hasFilters = search || type !== 'all' || category !== 'all' || account !== 'all' || datePreset !== 'all' || reviewOnly
  const clearFilters = () => {
    setSearch('')
    setType('all')
    setDatePreset('all')
    setReviewOnly(false)
    setParams(new URLSearchParams(), { replace: true })
  }

  const exportCsv = () => {
    if (!filtered.length) return toast.info('Nothing to export')
    downloadFile(`transactions-${format(new Date(), 'yyyy-MM-dd')}.csv`, transactionsToCsv(filtered, accounts, categories))
    toast.success(`Exported ${filtered.length} transactions`)
  }

  const banks = [...new Set(accounts.map((a) => a.bank))]

  return (
    <PageContainer>
      <PageHeader
        title="Transactions"
        description={`${sorted.length.toLocaleString('en-GB')} transactions across ${accounts.length} accounts`}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => openImport(account !== 'all' && !account.startsWith('bank:') ? account : undefined)}>
              <FileUp /> Import
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link to="/bills">
                <CalendarDays /> Upcoming bills
              </Link>
            </Button>
            <Button variant="outline" size="sm" onClick={exportCsv}>
              <Download /> Export CSV
            </Button>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus /> Add transaction
            </Button>
          </>
        }
      />
      <StatusBanner />

      <div className="surface flex flex-col gap-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                resetPaging()
              }}
              placeholder='Try "tesco over £20" or "eating out last month"'
              className="pl-9"
              aria-label="Search transactions"
              aria-describedby={hasSmartParts(parsed) ? 'search-understood' : undefined}
              enterKeyHint="search"
            />
          </div>
          {hasSmartParts(parsed) && (
            <div id="search-understood" className="order-last flex basis-full flex-wrap items-center gap-1.5 text-xs" aria-live="polite">
              <span className="text-muted-foreground">Looking for</span>
              {parsed.chips.map((c) => (
                <span key={c} className="rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary">
                  {c}
                </span>
              ))}
            </div>
          )}
          <Tabs value={type} onValueChange={(v) => setType(v as TypeFilter)}>
            <TabsList>
              <TabsTrigger value="all">All</TabsTrigger>
              <TabsTrigger value="expense">Expenses</TabsTrigger>
              <TabsTrigger value="income">Income</TabsTrigger>
              <TabsTrigger value="refund">Refunds</TabsTrigger>
              <TabsTrigger value="transfer">Transfers</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={account} onValueChange={(v) => setParam('account', v)}>
            <SelectTrigger size="sm" className="w-[200px]" aria-label="Filter by bank or account">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All banks & accounts</SelectItem>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Banks</SelectLabel>
                {banks.map((b) => (
                  <SelectItem key={b} value={`bank:${b}`}>
                    <BankLogo bank={b} size="sm" className="size-5" /> {BANKS[b].name}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Accounts</SelectLabel>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    <BankLogo bank={a.bank} size="sm" className="size-5" /> {a.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <CategorySelect value={category} onChange={(v) => setParam('category', v)} allowAll size="sm" className="w-[190px]" />
          <Select value={datePreset} onValueChange={(v) => setDatePreset(v as DatePreset)}>
            <SelectTrigger size="sm" className="w-[150px]" aria-label="Date range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All dates</SelectItem>
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="month">This month</SelectItem>
              <SelectItem value="last_month">Last month</SelectItem>
              <SelectItem value="3m">Last 3 months</SelectItem>
              <SelectItem value="year">This year</SelectItem>
              <SelectItem value="custom">Custom range…</SelectItem>
            </SelectContent>
          </Select>
          {datePreset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-[140px]" aria-label="From date" />
              <span className="text-xs text-muted-foreground">to</span>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-[140px]" aria-label="To date" />
            </div>
          )}
          <Select value={sort} onValueChange={(v) => setSort(v as SortKey)}>
            <SelectTrigger size="sm" className="w-[160px]" aria-label="Sort">
              <ArrowDownUp className="size-3.5" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="date_desc">Newest first</SelectItem>
              <SelectItem value="date_asc">Oldest first</SelectItem>
              <SelectItem value="amount_desc">Largest amount</SelectItem>
              <SelectItem value="amount_asc">Smallest amount</SelectItem>
            </SelectContent>
          </Select>
          <Button
            variant={reviewOnly ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setReviewOnly((v) => !v)}
            className={cn(reviewOnly && 'text-primary')}
          >
            <CircleAlert /> Needs review
            <span className="rounded-full bg-primary/15 px-1.5 text-[11px] text-primary tabular">{reviewCount}</span>
          </Button>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="ml-auto text-muted-foreground">
              <FilterX /> Clear
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <SummaryTile label="Transactions" value={<span className="tabular">{filtered.length.toLocaleString('en-GB')}</span>} />
        <SummaryTile label="Money in (income)" value={<Money minor={summary.income} className="text-positive" />} />
        <SummaryTile label="Money out (spending)" value={<Money minor={summary.spending} />} hint={summary.refunds ? <>after <Money minor={summary.refunds} /> refunds</> : undefined} />
        <SummaryTile label="Net" value={<Money minor={summary.net} showPlus className={summary.net >= 0 ? 'text-positive' : 'text-negative'} />} hint="transfers excluded" />
      </div>

      <div className="surface overflow-hidden">
        {groups && filtered.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-b px-5 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            <span>
              {groups.length.toLocaleString('en-GB')} {groups.length === 1 ? 'day' : 'days'} · net per day
            </span>
            <Button variant="ghost" size="sm" className="h-7 normal-case tracking-normal" onClick={() => setAll(!everyOpen)}>
              {everyOpen ? (
                <>
                  <ChevronsDownUp /> Collapse all
                </>
              ) : (
                <>
                  <ChevronsUpDown /> Expand all
                </>
              )}
            </Button>
          </div>
        )}
        <div className={cn('hidden grid-cols-[2rem_minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto] gap-3 border-b px-6 py-2.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase', !groups && 'md:grid')}>
          <span />
          <span>Merchant</span>
          <span>Category</span>
          <span>Account</span>
          <span className="text-right">Amount</span>
        </div>
        {filtered.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title={sorted.length ? 'No transactions match these filters' : 'No transactions yet'}
            description={sorted.length ? 'Try widening the date range or clearing filters.' : 'Import a bank statement, add one manually, or connect a bank (Phase 3).'}
            action={hasFilters ? <Button variant="outline" size="sm" onClick={clearFilters}>Clear filters</Button> : undefined}
          />
        ) : groups ? (
          <div className="flex flex-col p-2">
            {visibleGroups.map((g) => {
              const open = isOpen(g.key)
              return (
                <div key={g.key} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => toggleDay(g.key)}
                    aria-expanded={open}
                    aria-controls={`day-${g.key}`}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-accent/60',
                      open && 'sticky top-0 z-[1] bg-card',
                    )}
                  >
                    <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-90')} />
                    <span className="text-sm font-medium">{dayLabel(g.date)}</span>
                    <Money
                      minor={g.net}
                      showPlus
                      className={cn('ml-auto text-sm font-semibold', g.net > 0 ? 'text-positive' : g.net < 0 ? 'text-negative' : 'text-muted-foreground')}
                    />
                  </button>
                  {open && (
                    <div id={`day-${g.key}`} className="mb-2 ml-5 flex flex-col border-l pl-2 animate-in fade-in-0 slide-in-from-top-1 duration-150">
                      <Rows items={g.items} />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="flex flex-col p-2">
            <Rows items={visible} />
          </div>
        )}
        {groups
          ? groups.length > dayLimit && (
              <ShowMore key={dayLimit} onMore={() => setDayLimit((l) => l + (allOpen ? OPEN_DAY_PAGE : DAY_PAGE))}>
                Show more days ({(groups.length - dayLimit).toLocaleString('en-GB')} remaining)
              </ShowMore>
            )
          : filtered.length > limit && (
              <ShowMore key={limit} onMore={() => setLimit((l) => l + PAGE)}>
                Show more ({(filtered.length - limit).toLocaleString('en-GB')} remaining)
              </ShowMore>
            )}
      </div>
    </PageContainer>
  )
}

const Rows = memo(function Rows({ items }: { items: Transaction[] }) {
  return items.map((t) => <TransactionRow key={t.id} tx={t} />)
})

/** The end of the list: adds more by itself just before you scroll to it. Still a button, for keyboards. */
function ShowMore({ onMore, children }: { onMore: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const latest = useRef(onMore)
  latest.current = onMore
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && latest.current(), {
      root: el.closest('main'),
      rootMargin: '0px 0px 900px 0px',
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return (
    <div ref={ref} className="flex justify-center border-t p-3">
      <Button variant="ghost" size="sm" onClick={onMore}>
        {children}
      </Button>
    </div>
  )
}

function SummaryTile({ label, value, hint }: { label: string; value: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="surface px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  )
}
