import { useMemo, useState } from 'react'
import { differenceInCalendarDays, format } from 'date-fns'
import { Check, CircleHelp, Pencil, Repeat, RotateCcw, X } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { useCategoryLookup, useSubscriptions } from '@/hooks/useFinanceData'
import { annualCost, monthlyCost } from '@/domain/subscriptions'
import type { Subscription, SubscriptionFrequency } from '@/domain/types'
import { parseMoneyInput, minorToDecimalString } from '@/lib/money'
import { PageContainer, PageHeader, EmptyState } from '@/components/common/Page'
import { StatusBanner } from '@/components/common/StatusBanner'
import { Money, BigMoney } from '@/components/common/Money'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

const FREQ_LABEL: Record<SubscriptionFrequency, string> = { weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', yearly: 'Yearly' }

export function SubscriptionsPage() {
  const subs = useSubscriptions()
  const setOverride = useFinance((s) => s.setSubscriptionOverride)
  const clearOverride = useFinance((s) => s.clearSubscriptionOverride)
  const [tab, setTab] = useState<'active' | 'dismissed'>('active')
  const [editing, setEditing] = useState<Subscription | null>(null)
  const now = useMemo(() => new Date(), [])

  const active = subs.filter((s) => s.status !== 'dismissed')
  const dismissed = subs.filter((s) => s.status === 'dismissed')
  const toReview = active.filter((s) => s.status === 'detected').length
  const monthly = active.reduce((sum, s) => sum + monthlyCost(s), 0)
  const yearly = active.reduce((sum, s) => sum + annualCost(s), 0)
  const next30 = active
    .filter((s) => differenceInCalendarDays(new Date(s.nextExpectedAt), now) <= 30)
    .sort((a, b) => a.nextExpectedAt.localeCompare(b.nextExpectedAt))

  const list = tab === 'active' ? active : dismissed

  const confirm = (s: Subscription) => {
    setOverride({ merchantKey: s.merchantKey, status: 'confirmed', name: s.name, amountMinor: s.amountMinor, frequency: s.frequency })
    toast.success(`${s.name} confirmed as a subscription`)
  }
  const dismiss = (s: Subscription) => {
    setOverride({ merchantKey: s.merchantKey, status: 'dismissed' })
    toast(`${s.name} dismissed`, { action: { label: 'Undo', onClick: () => clearOverride(s.merchantKey) } })
  }

  return (
    <PageContainer>
      <PageHeader title="Subscriptions" description="Recurring payments detected automatically from your transaction history" />
      <StatusBanner />

      <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div className="surface p-4">
          <p className="text-[13px] text-muted-foreground">Estimated monthly cost</p>
          <BigMoney minor={monthly} className="mt-2 block text-2xl font-semibold" />
          <p className="mt-1 text-xs text-muted-foreground">{active.length} recurring payments</p>
        </div>
        <div className="surface p-4">
          <p className="text-[13px] text-muted-foreground">Estimated yearly cost</p>
          <BigMoney minor={yearly} className="mt-2 block text-2xl font-semibold" />
          <p className="mt-1 text-xs text-muted-foreground">If nothing changes</p>
        </div>
        <div className="surface p-4">
          <p className="text-[13px] text-muted-foreground">Waiting for your review</p>
          <p className="mt-2 text-2xl font-semibold tabular">{toReview}</p>
          <p className="mt-1 text-xs text-muted-foreground">Confirm or dismiss detected payments</p>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="surface min-w-0 overflow-hidden">
          <div className="flex items-center justify-between border-b p-3">
            <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
              <TabsList>
                <TabsTrigger value="active">Active ({active.length})</TabsTrigger>
                <TabsTrigger value="dismissed">Dismissed ({dismissed.length})</TabsTrigger>
              </TabsList>
            </Tabs>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <CircleHelp className="size-3.5" /> How detection works
                </span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">
                Payments to the same merchant at a regular interval (weekly, monthly, quarterly, yearly) with a consistent amount. Next payment dates are estimates
                based on that interval.
              </TooltipContent>
            </Tooltip>
          </div>
          {list.length === 0 ? (
            <EmptyState
              icon={Repeat}
              title={tab === 'active' ? 'No recurring payments detected yet' : 'Nothing dismissed'}
              description={tab === 'active' ? 'Detection needs at least 2–3 payments to the same merchant.' : undefined}
            />
          ) : (
            <div className="divide-y">
              <div className="hidden grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,0.8fr))_auto] gap-3 px-4 py-2 text-[11px] font-medium tracking-wide text-muted-foreground uppercase lg:grid">
                <span>Name</span>
                <span className="text-right">Charge</span>
                <span className="text-right">Per month</span>
                <span className="text-right">Per year</span>
                <span className="text-right">Next (est.)</span>
                <span className="w-[104px]" />
              </div>
              {list.map((s) => (
                <SubscriptionRow key={s.merchantKey} sub={s} onConfirm={confirm} onDismiss={dismiss} onEdit={setEditing} onRestore={(x) => clearOverride(x.merchantKey)} />
              ))}
            </div>
          )}
        </div>

        <div className="surface flex flex-col gap-3 p-4">
          <div>
            <p className="text-[15px] font-semibold tracking-tight">Next 30 days</p>
            <p className="text-xs text-muted-foreground">Estimated dates — the actual charge may move by a few days</p>
          </div>
          {next30.length === 0 && <p className="py-4 text-sm text-muted-foreground">Nothing expected.</p>}
          <ol className="relative flex flex-col gap-3 border-l pl-4">
            {next30.map((s) => {
              const days = differenceInCalendarDays(new Date(s.nextExpectedAt), now)
              return (
                <li key={s.merchantKey} className="relative">
                  <span className="absolute top-1.5 -left-[21px] size-2.5 rounded-full border-2 border-card bg-primary" />
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{s.name}</span>
                    <Money minor={s.amountMinor} className="font-medium" />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    around {format(new Date(s.nextExpectedAt), 'EEE d MMM')} · {days <= 0 ? 'due about now' : `~${days} days`}
                  </p>
                </li>
              )
            })}
          </ol>
          {next30.length > 0 && (
            <p className="border-t pt-3 text-xs text-muted-foreground">
              Total expected: <Money minor={next30.reduce((s, x) => s + x.amountMinor, 0)} className="font-medium text-foreground" />
            </p>
          )}
        </div>
      </section>

      <EditSubscriptionDialog sub={editing} onClose={() => setEditing(null)} />
    </PageContainer>
  )
}

function SubscriptionRow({
  sub: s,
  onConfirm,
  onDismiss,
  onEdit,
  onRestore,
}: {
  sub: Subscription
  onConfirm: (s: Subscription) => void
  onDismiss: (s: Subscription) => void
  onEdit: (s: Subscription) => void
  onRestore: (s: Subscription) => void
}) {
  const lookup = useCategoryLookup()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 lg:grid-cols-[minmax(0,2.2fr)_repeat(4,minmax(0,0.75fr))_auto]">
      <div className="flex min-w-0 items-center gap-3">
        <CategoryIcon category={lookup(s.categoryId)} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium">{s.name}</p>
            {s.status === 'detected' && <span className="shrink-0 rounded-md bg-primary/12 px-1.5 py-0.5 text-[10.5px] font-medium text-primary">Detected</span>}
            {s.status === 'confirmed' && <Check className="size-3.5 shrink-0 text-positive" aria-label="Confirmed" />}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {FREQ_LABEL[s.frequency]} · {s.occurrences} payments · last {format(new Date(s.lastPaymentAt), 'd MMM yyyy')}
            <span className="lg:hidden"> · <Money minor={monthlyCost(s)} />/mo</span>
          </p>
        </div>
      </div>
      <Money minor={s.amountMinor} className="hidden text-right text-sm lg:block" />
      <Money minor={monthlyCost(s)} className="hidden text-right text-sm font-medium lg:block" />
      <Money minor={annualCost(s)} className="hidden text-right text-sm text-muted-foreground lg:block" />
      <span className="hidden text-right text-sm text-muted-foreground lg:block">~{format(new Date(s.nextExpectedAt), 'd MMM')}</span>
      <div className={cn('flex w-[104px] justify-end gap-1')}>
        {s.status === 'dismissed' ? (
          <Button size="sm" variant="ghost" onClick={() => onRestore(s)}>
            <RotateCcw /> Restore
          </Button>
        ) : (
          <>
            {s.status === 'detected' && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="icon-sm" variant="ghost" className="text-positive" onClick={() => onConfirm(s)} aria-label="Confirm">
                    <Check />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Confirm subscription</TooltipContent>
              </Tooltip>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" onClick={() => onEdit(s)} aria-label="Edit">
                  <Pencil />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Edit</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => onDismiss(s)} aria-label="Dismiss">
                  <X />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Not a subscription — dismiss</TooltipContent>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  )
}

function EditSubscriptionDialog({ sub, onClose }: { sub: Subscription | null; onClose: () => void }) {
  const setOverride = useFinance((s) => s.setSubscriptionOverride)
  const [name, setName] = useState('')
  const [amount, setAmount] = useState('')
  const [frequency, setFrequency] = useState<SubscriptionFrequency>('monthly')
  const [error, setError] = useState('')
  const [lastKey, setLastKey] = useState<string | null>(null)
  if ((sub?.merchantKey ?? null) !== lastKey) {
    setLastKey(sub?.merchantKey ?? null)
    if (sub) {
      setName(sub.name)
      setAmount(minorToDecimalString(sub.amountMinor))
      setFrequency(sub.frequency)
      setError('')
    }
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    if (!sub) return
    const minor = parseMoneyInput(amount)
    if (!name.trim()) return setError('Enter a name')
    if (minor === null || minor <= 0) return setError('Enter an amount greater than zero')
    setOverride({ merchantKey: sub.merchantKey, status: 'confirmed', name: name.trim().slice(0, 80), amountMinor: minor, frequency })
    toast.success('Subscription updated')
    onClose()
  }

  return (
    <Dialog open={!!sub} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit subscription</DialogTitle>
          <DialogDescription>Saving also confirms it. Changes only affect how it's displayed and totalled.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-4" noValidate>
          <div className="grid gap-1.5">
            <Label htmlFor="sub-name">Name</Label>
            <Input id="sub-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="sub-amount">Charge (GBP)</Label>
              <Input id="sub-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Billing frequency</Label>
              <Select value={frequency} onValueChange={(v) => setFrequency(v as SubscriptionFrequency)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(FREQ_LABEL).map(([k, v]) => (
                    <SelectItem key={k} value={k}>
                      {v}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
