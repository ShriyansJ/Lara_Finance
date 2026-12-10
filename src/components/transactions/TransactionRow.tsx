import { memo } from 'react'
import { format } from 'date-fns'
import { ArrowLeftRight, CircleAlert, Clock, EyeOff, Undo2 } from 'lucide-react'
import type { Transaction } from '@/domain/types'
import { cn } from '@/lib/utils'
import { useAccountLookup, useCategoryLookup } from '@/hooks/useFinanceData'
import { useUI } from '@/store/uiStore'
import { CategoryBadge, CategoryIcon } from '@/components/common/CategoryIcon'
import { BankLogo } from '@/components/common/BankLogo'
import { Money } from '@/components/common/Money'

export function KindTag({ tx }: { tx: Transaction }) {
  if (tx.kind === 'transfer')
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
        <ArrowLeftRight className="size-3" /> Transfer
      </span>
    )
  if (tx.kind === 'refund')
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-positive/12 px-1.5 py-0.5 text-[11px] font-medium text-positive">
        <Undo2 className="size-3" /> Refund
      </span>
    )
  return null
}

interface RowProps {
  tx: Transaction
  /** Compact = dashboard list; full = transactions page with columns. */
  variant?: 'compact' | 'full'
}

/** Remembered: typing in the search box or opening a day doesn't redraw rows that haven't changed. */
export const TransactionRow = memo(function TransactionRow({ tx, variant = 'full' }: RowProps) {
  const category = useCategoryLookup()(tx.categoryId)
  const account = useAccountLookup()(tx.accountId)
  const openTransaction = useUI((s) => s.openTransaction)
  const showGbp = tx.currency !== 'GBP'

  return (
    <button
      type="button"
      onClick={() => openTransaction(tx.id)}
      className={cn(
        'group grid w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none',
        variant === 'full'
          ? 'grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_auto]'
          : 'grid-cols-[auto_minmax(0,1fr)_auto]',
        tx.excluded && 'opacity-55',
      )}
    >
      <CategoryIcon category={category} />
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{tx.merchantName}</span>
          {tx.status === 'pending' && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-warning/12 px-1.5 py-0.5 text-[11px] font-medium text-warning">
              <Clock className="size-3" /> Pending
            </span>
          )}
          <KindTag tx={tx} />
          {tx.needsReview && (
            <span title="Needs review: the automatic category is uncertain" className="shrink-0">
              <CircleAlert className="size-3.5 text-primary" aria-label="Needs review" />
            </span>
          )}
          {tx.excluded && <EyeOff className="size-3.5 shrink-0 text-muted-foreground" aria-label="Excluded from totals" />}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {variant === 'compact' ? (
            <>
              {category.name} · {format(new Date(tx.bookedAt), 'd MMM, HH:mm')}
            </>
          ) : (
            <>
              {tx.description}
              <span className="md:hidden"> · {account?.name}</span>
            </>
          )}
        </p>
      </div>
      {variant === 'full' && (
        <>
          <div className="hidden min-w-0 md:block">
            <CategoryBadge category={category} />
          </div>
          <div className="hidden min-w-0 items-center gap-2 md:flex">
            {account && <BankLogo bank={account.bank} size="sm" />}
            <span className="truncate text-xs text-muted-foreground">{account?.name ?? 'Deleted account'}</span>
          </div>
        </>
      )}
      <div className="flex flex-col items-end">
        <Money
          minor={tx.amountMinor}
          currency={tx.currency}
          colorize={tx.amountMinor > 0 && tx.kind !== 'transfer'}
          showPlus={tx.amountMinor > 0}
          className={cn('text-sm font-semibold', tx.kind === 'transfer' && 'text-muted-foreground')}
        />
        {showGbp ? (
          <Money minor={tx.baseAmountMinor} className="text-[11px] text-muted-foreground" />
        ) : variant === 'compact' && account ? (
          <span className="text-[11px] text-muted-foreground">{account.name}</span>
        ) : null}
      </div>
    </button>
  )
})
