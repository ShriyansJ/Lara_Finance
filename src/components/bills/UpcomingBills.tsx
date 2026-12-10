import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns'
import { CalendarDays, Check, ChevronRight } from 'lucide-react'
import { useFinance } from '@/store/financeStore'
import { useUI } from '@/store/uiStore'
import { useCategoryLookup, useSubscriptions } from '@/hooks/useFinanceData'
import { billsBetween, totalOf, upcomingBills, type BillOccurrence } from '@/domain/bills'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { Money } from '@/components/common/Money'
import { cn } from '@/lib/utils'
import { useAppName } from '@/lib/appName'

/** Expected bills from today for the next `days` days. */
export function useUpcomingBills(days: number) {
  const subs = useSubscriptions()
  return useMemo(() => {
    const now = new Date()
    return upcomingBills(subs, now, addDays(now, days))
  }, [subs, days])
}

/** Paid + expected bills in a date range (for the calendar). */
export function useBillsBetween(from: Date, to: Date) {
  const subs = useSubscriptions()
  const transactions = useFinance((s) => s.transactions)
  return useMemo(() => billsBetween(subs, transactions, from, to), [subs, transactions, from, to])
}

/** "Today", "Tomorrow", "Fri", "in 12 days". */
export function whenLabel(day: string, now = new Date()) {
  const d = parseISO(day)
  const n = differenceInCalendarDays(d, now)
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  if (n > 1 && n < 7) return format(d, 'EEEE')
  if (n < 0) return format(d, 'd MMM')
  return `in ${n} days`
}

export function BillRow({ bill, showDate = true }: { bill: BillOccurrence; showDate?: boolean }) {
  const lookup = useCategoryLookup()
  const openTx = useUI((s) => s.openTransaction)
  const d = parseISO(bill.day)
  const paid = bill.state === 'paid'
  const soon = !paid && differenceInCalendarDays(d, new Date()) <= 2
  const body = (
    <>
      {showDate ? (
        <span className={cn('flex size-10 shrink-0 flex-col items-center justify-center rounded-xl border leading-none', soon ? 'cherry-fill border-transparent text-white shadow-[0_4px_14px_rgb(200_16_46/0.3)]' : 'bg-muted/40')}>
          <span className={cn('text-[10px] font-medium uppercase', soon ? 'text-white/85' : 'text-muted-foreground')}>{format(d, 'EEE')}</span>
          <span className="mt-0.5 text-[15px] font-bold">{format(d, 'd')}</span>
        </span>
      ) : (
        <CategoryIcon category={lookup(bill.categoryId)} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{bill.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {paid ? (
            <span className="inline-flex items-center gap-1 text-positive">
              <Check className="size-3" /> Paid {format(d, 'd MMM')}
            </span>
          ) : (
            <>
              {whenLabel(bill.day)} · {bill.frequency}
            </>
          )}
        </span>
      </span>
      <Money minor={-bill.amountMinor} className={cn('text-sm font-semibold', paid && 'text-muted-foreground')} />
    </>
  )
  const cls = 'flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left'
  return paid && bill.transactionId ? (
    <button onClick={() => openTx(bill.transactionId!)} className={cn(cls, 'hover:bg-accent')}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  )
}

/** Dashboard card: what's coming out of your accounts soon. */
export function UpcomingBillsWidget({ className }: { className?: string }) {
  const appName = useAppName()
  const month = useUpcomingBills(30)
  const week = useMemo(() => month.filter((b) => differenceInCalendarDays(parseISO(b.day), new Date()) < 7), [month])
  const shown = month.slice(0, 5)

  return (
    <section className={cn('surface flex flex-col gap-4 p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-[17px] font-semibold tracking-tight">Upcoming bills</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Estimated from your regular payments</p>
        </div>
        <Link to="/bills" className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium hover:bg-accent">
          <CalendarDays className="size-3.5" /> Calendar
        </Link>
      </div>

      {month.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No regular bills spotted yet. {appName} finds them once a payment has repeated a few times.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-muted/50 px-3 py-2.5">
              <p className="text-[11px] text-muted-foreground">Next 7 days</p>
              <Money minor={totalOf(week)} className="text-lg font-bold" />
              <p className="text-[11px] text-muted-foreground">
                {week.length} bill{week.length === 1 ? '' : 's'}
              </p>
            </div>
            <div className="rounded-xl bg-muted/50 px-3 py-2.5">
              <p className="text-[11px] text-muted-foreground">Next 30 days</p>
              <Money minor={totalOf(month)} className="text-lg font-bold" />
              <p className="text-[11px] text-muted-foreground">
                {month.length} bill{month.length === 1 ? '' : 's'}
              </p>
            </div>
          </div>
          <div className="-mx-2 flex flex-col">
            {shown.map((b) => (
              <BillRow key={b.key} bill={b} />
            ))}
          </div>
          {month.length > shown.length && (
            <Link to="/bills" className="inline-flex items-center gap-1 self-start text-xs font-medium text-primary hover:underline">
              See all {month.length} <ChevronRight className="size-3.5" />
            </Link>
          )}
        </>
      )}
    </section>
  )
}
