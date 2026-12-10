import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format, formatDistanceToNowStrict, differenceInCalendarDays } from 'date-fns'
import { Check, ExternalLink, FileSpreadsheet, FileUp, FlaskConical, Loader2, Landmark, Link2, MoreHorizontal, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, Unplug, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { totalBalance } from '@/domain/finance'
import { isConnectableBank, type Account, type BankConnection, type BankId, type ConnectableBank } from '@/domain/types'
import { toBaseMinor } from '@/lib/fx'
import { PageContainer, PageHeader, EmptyState } from '@/components/common/Page'
import { StatusBanner } from '@/components/common/StatusBanner'
import { BankLogo, BANKS } from '@/components/common/BankLogo'
import { BigMoney, Money } from '@/components/common/Money'
import { ConnectionStatusBadge } from '@/components/common/AccountCard'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { AddAccountDialog } from '@/components/accounts/AddAccountDialog'
import { useUI } from '@/store/uiStore'
import { cn } from '@/lib/utils'
import { refreshBankServerStatus, reload, startBankConnection } from '@/data/liveSession'
import { trackedTransfers } from '@/domain/tracking'
import { useAppName } from '@/lib/appName'

const PROVIDER_LABEL: Record<string, string> = {
  truelayer: 'via TrueLayer',
  csv: 'CSV import',
  manual: 'Manual',
}

export function AccountsPage() {
  const connections = useFinance((s) => s.connections)
  const accounts = useFinance((s) => s.accounts)
  const transactions = useFinance((s) => s.transactions)
  const openImport = useUI((s) => s.openImport)
  const [connectOpen, setConnectOpen] = useState(false)
  const [params, setParams] = useSearchParams()
  const [addOpen, setAddOpen] = useState(params.get('add') === '1')
  useEffect(() => {
    if (params.get('add') === '1') {
      setAddOpen(true)
      setParams({}, { replace: true })
    }
  }, [params, setParams])
  const [editing, setEditing] = useState<Account | null>(null)
  const manualAccounts = useMemo(() => accounts.filter((a) => !a.connectionId), [accounts])

  const total = useMemo(() => totalBalance(accounts), [accounts])
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of transactions) m.set(t.accountId, (m.get(t.accountId) ?? 0) + 1)
    return m
  }, [transactions])

  return (
    <PageContainer>
      <PageHeader
        title="Accounts"
        description="Your bank connections, balances and sync status"
        actions={
          <>
            <Button size="sm" variant="outline" onClick={() => openImport()}>
              <FileUp /> Import statement
            </Button>
            <Button size="sm" variant="outline" onClick={() => setAddOpen(true)}>
              <Wallet /> Add account
            </Button>
            <Button size="sm" onClick={() => setConnectOpen(true)}>
              <Plus /> Connect a bank
            </Button>
          </>
        }
      />
      <StatusBanner />

      <div className="surface flex flex-wrap items-center gap-x-10 gap-y-3 p-5">
        <div>
          <p className="text-xs text-muted-foreground">Combined balance (GBP)</p>
          <BigMoney minor={total} className="text-3xl font-semibold" />
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <Stat label="Banks" value={connections.length} />
          <Stat label="Accounts" value={accounts.length} />
          <Stat label="Included in totals" value={accounts.filter((a) => a.includeInTotals).length} />
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground md:ml-auto">
          <ShieldCheck className="size-3.5 text-positive" /> Read-only access · this app can never move money
        </p>
      </div>

      {connections.map((c) => (
        <ConnectionCard key={c.id} connection={c} counts={counts} />
      ))}

      {manualAccounts.length > 0 && (
        <section className="surface overflow-hidden">
          <div className="flex flex-wrap items-center gap-3 border-b p-4">
            <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <FileSpreadsheet className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-semibold">Your accounts</h2>
              <p className="text-xs text-muted-foreground">Kept up to date with statement imports and manual entries — not connected to a bank yet</p>
            </div>
          </div>
          <div className="divide-y">
            {manualAccounts.map((a) => (
              <ManualAccountRow key={a.id} account={a} count={counts.get(a.id) ?? 0} onEdit={() => setEditing(a)} />
            ))}
          </div>
        </section>
      )}

      {connections.length === 0 && manualAccounts.length === 0 && (
        <div className="surface">
          <EmptyState
            icon={Landmark}
            title="No accounts yet"
            description="Connect your bank to bring in transactions automatically, import a statement, or add an account to track by hand."
            action={
              <div className="flex gap-2">
                <Button onClick={() => openImport()}>
                  <FileUp /> Import a statement
                </Button>
                <Button variant="outline" onClick={() => setAddOpen(true)}>
                  Add account
                </Button>
              </div>
            }
          />
        </div>
      )}

      <ConnectDialog open={connectOpen} onOpenChange={setConnectOpen} />
      <AddAccountDialog open={addOpen || !!editing} onOpenChange={(o) => !o && (setAddOpen(false), setEditing(null))} editing={editing} />
    </PageContainer>
  )
}

/** "Updates automatically from transfers on …" with how many were applied since the last correction. */
function TrackingNote({ account: a }: { account: Account }) {
  const source = useFinance((s) => s.accounts.find((x) => x.id === a.tracking?.sourceAccountId))
  const moves = useFinance((s) => (a.tracking ? trackedTransfers(a.tracking, s.transactions).length : 0))
  if (!a.tracking) return null
  return (
    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-primary">
      <RefreshCw className="size-3" />
      {source ? `Updates automatically from transfers on ${source.name} (${source.currency})` : 'Its source account was removed — balance no longer updates'}
      {source && ` · ${moves} since your last correction`}
    </p>
  )
}

function ManualAccountRow({ account: a, count, onEdit }: { account: Account; count: number; onEdit: () => void }) {
  const updateAccount = useFinance((s) => s.updateAccount)
  const deleteAccount = useFinance((s) => s.deleteAccount)
  const openImport = useUI((s) => s.openImport)
  const [confirm, setConfirm] = useState(false)
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 md:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto]">
      <BankLogo bank={a.bank} />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{a.name}</p>
        <p className="text-xs text-muted-foreground">
          {BANKS[a.bank].name === 'Manual' ? 'Other' : BANKS[a.bank].name} · {a.currency}
          {a.mask ? ` · ending ${a.mask}` : ''} ·{' '}
          <Link to={`/transactions?account=${a.id}`} className="text-primary hover:underline">
            {count} transactions
          </Link>
          {a.balanceUpdatedAt && ` · balance as of ${format(new Date(a.balanceUpdatedAt), 'd MMM yyyy')}`}
        </p>
        {a.tracking && <TrackingNote account={a} />}
      </div>
      <div className="text-right">
        <Money minor={a.balanceMinor} currency={a.currency} className="font-semibold" />
        {a.currency !== 'GBP' && (
          <p className="text-[11px] text-muted-foreground">
            ≈ <Money minor={toBaseMinor(a.balanceMinor, a.currency)} />
          </p>
        )}
      </div>
      <label className="hidden items-center gap-2 text-xs text-muted-foreground md:flex">
        In totals
        <Switch checked={a.includeInTotals} onCheckedChange={(v) => updateAccount(a.id, { includeInTotals: v })} />
      </label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Options for ${a.name}`}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => openImport(a.id)}>
            <FileUp /> Import statement
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onEdit}>
            <Pencil /> Edit / update balance
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setConfirm(true)}>
            <Trash2 /> Delete account
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{a.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes the account and its {count} transaction{count === 1 ? '' : 's'}. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                deleteAccount(a.id)
                setConfirm(false)
                toast.success(`${a.name} deleted`)
              }}
            >
              Delete account
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-semibold tabular">{value}</p>
    </div>
  )
}

function ConnectionCard({ connection: c, counts }: { connection: BankConnection; counts: Map<string, number> }) {
  const allAccounts = useFinance((s) => s.accounts)
  const accounts = useMemo(() => allAccounts.filter((a) => a.connectionId === c.id), [allAccounts, c.id])
  const syncing = useFinance((s) => !!s.syncing[c.id])
  const sync = useFinance((s) => s.syncConnection)
  const reauth = useFinance((s) => s.reauthoriseConnection)
  const disconnect = useFinance((s) => s.disconnectConnection)
  const updateAccount = useFinance((s) => s.updateAccount)
  const [confirm, setConfirm] = useState(false)
  const bank = BANKS[c.bank]
  const consentDays = c.consentExpiresAt ? differenceInCalendarDays(new Date(c.consentExpiresAt), new Date()) : null
  const needsReauth = c.status === 'expiring_soon' || c.status === 'expired' || c.status === 'disconnected'
  const sandbox = useFinance((s) => s.bankServer?.environment === 'sandbox')

  const onSync = async () => {
    const r = await sync(c.id)
    if (r.ok) toast.success(`${bank.name} synced`, { description: r.message })
    else toast.error(`${bank.name} sync failed`, { description: r.message })
  }
  const onReauth = async () => {
    const r = await reauth(c.id)
    if (r.ok) toast.info(`Reconnect ${bank.name} in your browser`, { description: r.message })
    else toast.error(`Couldn't reconnect ${bank.name}`, { description: r.message })
  }

  return (
    <section className="surface overflow-hidden">
      <div className="flex flex-wrap items-center gap-4 border-b p-4">
        <BankLogo bank={c.bank} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">{bank.name}</h2>
            <span
              className={cn(
                'rounded-md px-1.5 py-0.5 text-[11px] font-medium',
                sandbox ? 'bg-warning/12 text-warning' : 'bg-muted text-muted-foreground',
              )}
            >
              {PROVIDER_LABEL[c.provider]}
              {sandbox && ' · sandbox test data'}
            </span>
            <ConnectionStatusBadge status={c.status} />
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {c.lastSyncedAt ? `Last synced ${formatDistanceToNowStrict(new Date(c.lastSyncedAt))} ago` : 'Never synced'}
            {consentDays !== null && (
              <>
                {' · '}
                <span className={cn(consentDays <= 7 && 'font-medium text-warning')}>
                  Consent {consentDays < 0 ? 'expired' : `expires in ${consentDays} day${consentDays === 1 ? '' : 's'}`} ({format(new Date(c.consentExpiresAt!), 'd MMM yyyy')})
                </span>
              </>
            )}
          </p>
          {c.lastSyncError && <p className="mt-1 text-xs text-negative">Last error: {c.lastSyncError}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {needsReauth && (
            <Button size="sm" onClick={onReauth} disabled={syncing}>
              <Link2 /> Reconnect
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onSync} disabled={syncing || c.status === 'disconnected' || c.status === 'expired'}>
            <RefreshCw className={cn(syncing && 'animate-spin')} /> {syncing ? 'Syncing…' : 'Sync'}
          </Button>
          <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirm(true)}>
            <Unplug /> Disconnect
          </Button>
        </div>
      </div>
      <div className="divide-y">
        {accounts.map((a) => (
          <div key={a.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-4 py-3 md:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{a.name}</p>
              <p className="text-xs text-muted-foreground">
                {a.type === 'savings' ? 'Savings' : 'Current'} · {a.currency}
                {a.mask ? ` · ending ${a.mask}` : ''} ·{' '}
                <Link to={`/transactions?account=${a.id}`} className="text-primary hover:underline">
                  {counts.get(a.id) ?? 0} transactions
                </Link>
              </p>
            </div>
            <div className="text-right">
              <Money minor={a.balanceMinor} currency={a.currency} className="font-semibold" />
              {a.currency !== 'GBP' && (
                <p className="text-[11px] text-muted-foreground">
                  ≈ <Money minor={toBaseMinor(a.balanceMinor, a.currency)} />
                </p>
              )}
            </div>
            <label className="col-span-2 flex items-center justify-end gap-2 text-xs text-muted-foreground md:col-span-2">
              Include in totals
              <Switch checked={a.includeInTotals} onCheckedChange={(v) => updateAccount(a.id, { includeInTotals: v })} />
            </label>
          </div>
        ))}
      </div>

      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {bank.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This revokes the app's read-only access. You can keep the transactions already
              imported for your history, or delete them permanently.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="outline"
              onClick={() => {
                setConfirm(false)
                disconnect(c.id, false)
                  .then(() => toast.success(`${bank.name} disconnected`, { description: 'Access was revoked. Your history was kept.' }))
                  .catch((e) => toast.error(`Couldn't disconnect ${bank.name}`, { description: e instanceof Error ? e.message : undefined }))
              }}
            >
              Disconnect, keep history
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirm(false)
                disconnect(c.id, true)
                  .then(() => toast.success(`${bank.name} disconnected and its data deleted`))
                  .catch((e) => toast.error(`Couldn't disconnect ${bank.name}`, { description: e instanceof Error ? e.message : undefined }))
              }}
            >
              Disconnect & delete data
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

const CONNECT_OPTIONS: { bank: ConnectableBank; note: string }[] = [
  { bank: 'monzo', note: 'Current accounts and joint accounts' },
  { bank: 'revolut', note: 'Personal accounts, all currency wallets' },
  { bank: 'santander', note: 'Current accounts, savers and credit cards' },
  { bank: 'starling', note: 'Personal and joint accounts' },
  { bank: 'natwest', note: 'Current accounts, savings and credit cards' },
  { bank: 'lloyds', note: 'Current accounts, savings and credit cards' },
  { bank: 'hsbc', note: 'Current accounts, savings and credit cards' },
  { bank: 'nationwide', note: 'Current accounts, savings and credit cards' },
  { bank: 'barclays', note: 'Current accounts and savings' },
]

function ConnectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const appName = useAppName()
  const openImport = useUI((s) => s.openImport)
  const mode = useFinance((s) => s.mode)
  const bankServer = useFinance((s) => s.bankServer)
  const [busy, setBusy] = useState<BankId | null>(null)
  const [waiting, setWaiting] = useState<BankId | null>(null)
  const [error, setError] = useState('')
  const connections = useFinance((s) => s.connections)
  const reauth = useFinance((s) => s.reauthoriseConnection)
  const live = mode === 'live'
  const sandbox = bankServer?.environment === 'sandbox'
  /** The current (not disconnected) connection for a bank, if there is one. */
  const connectionFor = (bank: BankId) => connections.find((c) => c.bank === bank && c.status !== 'disconnected')

  const reconnect = async (bank: BankId, connectionId: string) => {
    setBusy(bank)
    setError('')
    try {
      const r = await reauth(connectionId)
      if (r.ok) setWaiting(bank)
      else setError(r.message)
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (open && live) void refreshBankServerStatus()
    if (!open) {
      setWaiting(null)
      setError('')
    }
  }, [open, live])

  const connect = async (bank: BankId) => {
    if (!isConnectableBank(bank)) return
    setBusy(bank)
    setError('')
    try {
      await startBankConnection(bank)
      setWaiting(bank)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not start the connection')
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Connect a bank</DialogTitle>
          <DialogDescription>
            Banks connect through regulated Open Banking: you approve read-only access on your bank's own website or app. {appName} never sees or
            stores your banking password, and can never move money.
          </DialogDescription>
        </DialogHeader>

        {waiting ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <Loader2 className="size-7 animate-spin text-primary" />
            <p className="font-medium">Finish in your browser</p>
            <p className="max-w-sm text-sm text-muted-foreground">
              Approve access for {BANKS[waiting].name} in the page that just opened. When it says “Bank connected”, come back here — your accounts and
              transactions will appear automatically.
            </p>
            <div className="flex gap-2">
              <Button
                onClick={async () => {
                  await reload()
                  onOpenChange(false)
                }}
              >
                I've finished
              </Button>
              <Button variant="ghost" onClick={() => setWaiting(null)}>
                Back
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {live && bankServer && sandbox && (
              <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/[0.06] p-3 text-xs text-muted-foreground">
                <FlaskConical className="size-4 shrink-0 text-warning" />
                <p>
                  <span className="font-medium text-warning">Sandbox mode.</span> Your server uses the TrueLayer test
                  environment: you'll log in to a <em>test bank</em> and get test data, which will be labelled as sandbox data. No real account is connected.
                </p>
              </div>
            )}
            <div className="-mx-1 flex max-h-[min(52vh,420px)] flex-col gap-2 overflow-y-auto px-1">
            {CONNECT_OPTIONS.map((o) => (
              <div key={o.bank} className="flex items-center gap-3 rounded-lg border p-3">
                <BankLogo bank={o.bank} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{BANKS[o.bank].name}</p>
                  <p className="text-xs text-muted-foreground">{o.note}</p>
                </div>
                {(() => {
                  const conn = connectionFor(o.bank)
                  if (!conn) return null
                  if (conn.status === 'connected' || conn.status === 'expiring_soon')
                    return (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-positive/10 px-2.5 py-1.5 text-xs font-medium text-positive">
                        <Check className="size-3.5" /> Connected
                      </span>
                    )
                  return live && bankServer ? (
                    <Button size="sm" variant="outline" onClick={() => void reconnect(o.bank, conn.id)} disabled={!!busy}>
                      {busy === o.bank ? <Loader2 className="animate-spin" /> : <RefreshCw />} Reconnect
                    </Button>
                  ) : (
                    <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">Needs reconnecting</span>
                  )
                })() ??
                (live && bankServer ? (
                  <Button size="sm" onClick={() => void connect(o.bank)} disabled={!!busy}>
                    {busy === o.bank ? <Loader2 className="animate-spin" /> : <ExternalLink />} Connect
                  </Button>
                ) : (
                  <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">{live ? 'Unavailable' : 'Needs cloud'}</span>
                ))}
              </div>
            ))}
            <div className="flex items-center gap-3 rounded-lg border p-3 opacity-80">
              <BankLogo bank="chase" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{BANKS.chase.name}</p>
                <p className="text-xs text-muted-foreground">Chase UK doesn't offer Open Banking access yet. Import a statement or track it by hand.</p>
              </div>
              <span className="rounded-md bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">Import only</span>
            </div>
            </div>
            <div className="flex items-center gap-3 rounded-lg border border-dashed p-3">
              <span className="flex size-8 items-center justify-center rounded-lg bg-muted">
                <FileSpreadsheet className="size-4 text-muted-foreground" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Import a statement</p>
                <p className="text-xs text-muted-foreground">Works for any bank, using its CSV / text export</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => (onOpenChange(false), openImport())}>
                Import
              </Button>
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            {!live && (
              <p className="rounded-lg bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground">
                Your data is on this computer only. Bank connections need cloud mode (Settings → Account & cloud) and a bank provider set up on your server —
                see docs/BANK-CONNECTIONS.md. Statement import works right now.
              </p>
            )}
            {live && !bankServer && (
              <p className="rounded-lg bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground">
                {appName} can't reach the bank connection service right now. Check your signal, then close this and try again. You can still import a
                statement.
              </p>
            )}
          </div>
        )}
        {!waiting && (
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
