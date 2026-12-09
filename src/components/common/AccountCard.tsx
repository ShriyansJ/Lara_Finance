import { formatDistanceToNowStrict } from 'date-fns'
import { AlertTriangle, CheckCircle2, CircleSlash, Clock3, FileSpreadsheet, RefreshCw, XCircle } from 'lucide-react'
import type { Account, BankConnection, ConnectionStatus } from '@/domain/types'
import { cn } from '@/lib/utils'
import { toBaseMinor } from '@/lib/fx'
import { BankLogo, BANKS } from './BankLogo'
import { BigMoney, Money } from './Money'

export const STATUS_META: Record<ConnectionStatus, { label: string; className: string; icon: typeof CheckCircle2 }> = {
  connected: { label: 'Connected', className: 'text-positive', icon: CheckCircle2 },
  expiring_soon: { label: 'Reconnect soon', className: 'text-warning', icon: Clock3 },
  expired: { label: 'Consent expired', className: 'text-negative', icon: XCircle },
  error: { label: 'Sync error', className: 'text-negative', icon: AlertTriangle },
  disconnected: { label: 'Disconnected', className: 'text-muted-foreground', icon: CircleSlash },
}

export function ConnectionStatusBadge({ status, className }: { status: ConnectionStatus; className?: string }) {
  const meta = STATUS_META[status]
  const Icon = meta.icon
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-medium', meta.className, className)}>
      <Icon className="size-3.5" />
      {meta.label}
    </span>
  )
}

const TYPE_LABEL = { current: 'Current', savings: 'Savings', credit_card: 'Credit card', cash: 'Cash' }

export function AccountCard({
  account,
  connection,
  syncing,
  onClick,
}: {
  account: Account
  connection?: BankConnection
  syncing?: boolean
  onClick?: () => void
}) {
  const bank = BANKS[account.bank]
  const status = connection?.status
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'surface group relative flex min-w-0 flex-col gap-4 overflow-hidden p-4 text-left transition-all hover:-translate-y-px hover:border-primary/30',
        !account.includeInTotals && 'opacity-70',
      )}
    >
      <span
        className="pointer-events-none absolute -top-16 -right-16 size-36 rounded-full opacity-[0.10] blur-2xl transition-opacity group-hover:opacity-20"
        style={{ backgroundColor: bank.bg === '#0a0a0b' ? '#8b8bff' : bank.bg }}
      />
      <div className="flex items-center gap-3">
        <BankLogo bank={account.bank} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{account.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {bank.name} · {TYPE_LABEL[account.type]}
            {account.mask ? ` ·· ${account.mask}` : ''}
          </p>
        </div>
        <span className="ml-auto shrink-0 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold text-muted-foreground">{account.currency}</span>
      </div>
      <div>
        <BigMoney minor={account.balanceMinor} currency={account.currency} className="text-xl font-semibold" />
        {account.currency !== 'GBP' && (
          <p className="text-xs text-muted-foreground">
            ≈ <Money minor={toBaseMinor(account.balanceMinor, account.currency)} />
          </p>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        {status ? (
          <>
            <ConnectionStatusBadge status={status} />
            <span className="inline-flex items-center gap-1 truncate">
              <RefreshCw className={cn('size-3', syncing && 'animate-spin text-primary')} />
              {syncing ? 'Syncing…' : account.lastSyncedAt ? `${formatDistanceToNowStrict(new Date(account.lastSyncedAt))} ago` : 'Never'}
            </span>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <FileSpreadsheet className="size-3.5" /> Manual / CSV
            </span>
            <span className="truncate">
              {account.balanceUpdatedAt ? `Balance ${formatDistanceToNowStrict(new Date(account.balanceUpdatedAt))} ago` : ''}
            </span>
          </>
        )}
      </div>
    </button>
  )
}
