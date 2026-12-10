import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, isToday, parseISO, startOfMonth, startOfWeek, subMonths } from 'date-fns'
import { ChevronLeft, ChevronRight, Info } from 'lucide-react'
import { useFinance } from '@/store/financeStore'
import { dayKey, totalOf, type BillOccurrence } from '@/domain/bills'
import { BillRow, useBillsBetween } from '@/components/bills/UpcomingBills'
import { PageContainer, PageHeader } from '@/components/common/Page'
import { Money } from '@/components/common/Money'
import { Button } from '@/components/ui/button'
import { formatMoney } from '@/lib/money'
import { cn } from '@/lib/utils'
import { useAppName } from '@/lib/appName'

export function BillsPage() {
  const appName = useAppName()
  const weekStartsOn = useFinance((s) => s.settings.weekStartsOn)
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [selected, setSelected] = useState(() => dayKey(new Date()))

  const range = useMemo(() => ({ from: startOfMonth(month), to: endOfMonth(month) }), [month])
  const bills = useBillsBetween(range.from, range.to)
  const byDay = useMemo(() => {
    const m = new Map<string, BillOccurrence[]>()
    for (const b of bills) m.set(b.day, [...(m.get(b.day) ?? []), b])
    return m
  }, [bills])
  const days = useMemo(
    () => eachDayOfInterval({ start: startOfWeek(range.from, { weekStartsOn }), end: endOfWeek(range.to, { weekStartsOn }) }),
    [range, weekStartsOn],
  )
  const upcoming = bills.filter((b) => b.state === 'upcoming')
  const paid = bills.filter((b) => b.state === 'paid')
  const selectedBills = byDay.get(selected) ?? []

  const goMonth = (m: Date) => {
    setMonth(m)
    setSelected(isSameMonth(m, new Date()) ? dayKey(new Date()) : dayKey(startOfMonth(m)))
  }

  return (
    <PageContainer>
      <PageHeader title="Upcoming bills" description="Your regular payments on a calendar — paid ones and the ones still to come." />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(320px,0.8fr)]">
        <section className="surface flex flex-col gap-4 p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" size="icon" className="size-9 rounded-xl" onClick={() => goMonth(subMonths(month, 1))} aria-label="Previous month">
              <ChevronLeft />
            </Button>
            <div className="text-center">
              <p className="text-[17px] font-semibold tracking-tight">{format(month, 'MMMM yyyy')}</p>
              {!isSameMonth(month, new Date()) && (
                <button onClick={() => goMonth(startOfMonth(new Date()))} className="text-xs text-primary hover:underline">
                  Back to this month
                </button>
              )}
            </div>
            <Button variant="outline" size="icon" className="size-9 rounded-xl" onClick={() => goMonth(addMonths(month, 1))} aria-label="Next month">
              <ChevronRight />
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-muted/50 px-3 py-2.5">
              <p className="text-[11px] text-muted-foreground">Still to pay</p>
              <Money minor={totalOf(upcoming)} className="text-lg font-bold" />
              <p className="text-[11px] text-muted-foreground">
                {upcoming.length} bill{upcoming.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="rounded-xl bg-muted/50 px-3 py-2.5">
              <p className="text-[11px] text-muted-foreground">Already paid</p>
              <Money minor={totalOf(paid)} className="text-lg font-bold text-muted-foreground" />
              <p className="text-[11px] text-muted-foreground">
                {paid.length} bill{paid.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>

          <div role="grid" aria-label={`Bills in ${format(month, 'MMMM yyyy')}`} className="grid grid-cols-7 gap-1">
            {days.slice(0, 7).map((d) => (
              <div key={d.toISOString()} className="pb-1 text-center text-[11px] font-medium text-muted-foreground">
                {format(d, 'EEEEE')}
                <span className="hidden sm:inline">{format(d, 'EEE').slice(1)}</span>
              </div>
            ))}
            {days.map((d) => {
              const key = dayKey(d)
              const list = byDay.get(key) ?? []
              const inMonth = isSameMonth(d, month)
              const due = list.filter((b) => b.state === 'upcoming')
              const done = list.filter((b) => b.state === 'paid')
              const total = totalOf(list)
              return (
                <button
                  key={key}
                  role="gridcell"
                  aria-selected={selected === key}
                  aria-label={`${format(d, 'd MMMM')}${list.length ? `, ${list.length} bill${list.length === 1 ? '' : 's'}, ${formatMoney(total)}` : ''}`}
                  disabled={!inMonth}
                  onClick={() => setSelected(key)}
                  className={cn(
                    'flex aspect-square min-h-11 flex-col items-center justify-start gap-0.5 rounded-xl border border-transparent p-1 text-sm transition-colors sm:aspect-[1.15] sm:p-1.5',
                    !inMonth && 'pointer-events-none opacity-25',
                    inMonth && 'hover:bg-accent',
                    list.length > 0 && inMonth && 'bg-muted/40',
                    selected === key && 'border-primary/60 bg-primary/10',
                  )}
                >
                  <span className={cn('flex size-6 items-center justify-center rounded-full text-[13px]', isToday(d) && 'bg-primary font-semibold text-primary-foreground')}>
                    {format(d, 'd')}
                  </span>
                  {list.length > 0 && inMonth && (
                    <>
                      <span className="flex gap-0.5">
                        {due.slice(0, 3).map((b) => (
                          <span key={b.key} className="size-1.5 rounded-full bg-primary" />
                        ))}
                        {done.slice(0, 3).map((b) => (
                          <span key={b.key} className="size-1.5 rounded-full bg-muted-foreground/60" />
                        ))}
                      </span>
                      <span className={cn('sensitive hidden text-[11px] tabular sm:block', due.length ? 'font-medium' : 'text-muted-foreground')}>
                        {formatMoney(total, 'GBP', { compact: true })}
                      </span>
                    </>
                  )}
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-primary" /> Expected
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-muted-foreground/60" /> Paid
            </span>
          </div>
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          <section className="surface flex flex-col gap-2 p-4 sm:p-5">
            <h3 className="text-[15px] font-semibold">{format(parseISO(selected), 'EEEE d MMMM')}</h3>
            {selectedBills.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">No bills on this day.</p>
            ) : (
              <div className="-mx-2 flex flex-col">
                {selectedBills.map((b) => (
                  <BillRow key={b.key} bill={b} showDate={false} />
                ))}
              </div>
            )}
          </section>

          <section className="surface flex flex-col gap-2 p-4 sm:p-5">
            <h3 className="text-[15px] font-semibold">All bills in {format(month, 'MMMM')}</h3>
            {bills.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                No regular bills found for this month. {appName} spots a bill once the same payment has repeated a few times — check{' '}
                <Link to="/subscriptions" className="text-primary hover:underline">
                  Subscriptions
                </Link>{' '}
                to confirm or add ones it missed.
              </p>
            ) : (
              <div className="-mx-2 flex flex-col">
                {bills.map((b) => (
                  <BillRow key={b.key} bill={b} />
                ))}
              </div>
            )}
          </section>

          <p className="flex gap-2 px-1 text-xs leading-relaxed text-muted-foreground">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            Upcoming dates and amounts are estimates from your past payments — banks don't share future payments. Hide a bill by dismissing it on the{' '}
            Subscriptions page.
          </p>
        </div>
      </div>
    </PageContainer>
  )
}
