import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { CircleAlert, Clock, Copy, Sparkles, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { useUI } from '@/store/uiStore'
import { useAccountLookup, useCategoryLookup } from '@/hooks/useFinanceData'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { BankLogo, BANKS } from '@/components/common/BankLogo'
import { Money } from '@/components/common/Money'
import { CategorySelect } from './CategorySelect'
import { KindTag } from './TransactionRow'
import type { TransactionKind } from '@/domain/types'
import { cn } from '@/lib/utils'

const SOURCE_LABEL: Record<string, string> = {
  user: 'Set by you',
  merchant_rule: 'Your merchant rule',
  builtin_merchant: 'Known merchant',
  keyword: 'Description keywords',
  pattern: 'Transaction pattern',
  ai: 'Claude AI',
  fallback: 'No match — default',
}

const KIND_OPTIONS: { value: TransactionKind; label: string; hint: string }[] = [
  { value: 'expense', label: 'Expense', hint: 'Counts towards spending' },
  { value: 'income', label: 'Income', hint: 'Counts towards income' },
  { value: 'refund', label: 'Refund', hint: 'Reduces spending in its category' },
  { value: 'transfer', label: 'Transfer', hint: 'Between your own accounts — ignored in totals' },
]

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 text-right">{children}</span>
    </div>
  )
}

export function TransactionDetailSheet() {
  const id = useUI((s) => s.openTransactionId)
  const openTransaction = useUI((s) => s.openTransaction)
  const tx = useFinance((s) => s.transactions.find((t) => t.id === id))
  const pair = useFinance((s) => (tx?.transferPairId ? s.transactions.find((t) => t.id === tx.transferPairId) : undefined))
  const updateTransaction = useFinance((s) => s.updateTransaction)
  const setCategory = useFinance((s) => s.setTransactionCategory)
  const deleteTransaction = useFinance((s) => s.deleteTransaction)
  const category = useCategoryLookup()
  const account = useAccountLookup()

  const [remember, setRemember] = useState(true)
  const [notes, setNotes] = useState('')

  useEffect(() => {
    setNotes(tx?.notes ?? '')
    setRemember(true)
  }, [tx?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const acc = tx ? account(tx.accountId) : undefined
  const cat = tx ? category(tx.categoryId) : undefined

  const onCategory = (categoryId: string) => {
    if (!tx) return
    const count = setCategory(tx.id, categoryId, { remember, applyToPast: remember })
    const name = category(categoryId).name
    toast.success(`Categorised as ${name}`, {
      description: remember
        ? `Future ${tx.merchantName} transactions will be ${name}${count > 1 ? ` · ${count - 1} past transaction${count === 2 ? '' : 's'} updated` : ''}.`
        : 'Only this transaction was changed.',
    })
  }

  const saveNotes = () => {
    if (tx && notes !== tx.notes) {
      updateTransaction(tx.id, { notes: notes.slice(0, 2000) })
      toast.success('Note saved')
    }
  }

  return (
    <Sheet open={!!tx} onOpenChange={(o) => !o && (saveNotes(), openTransaction(null))}>
      <SheetContent className="w-full gap-0 bg-card p-0 pt-(--app-top) sm:max-w-[440px]">
        {tx && cat && (
          <>
            <SheetHeader className="shrink-0 gap-4 border-b p-5">
              <div className="flex items-center gap-3 pr-6">
                <CategoryIcon category={cat} size="lg" />
                <div className="min-w-0">
                  <SheetTitle className="truncate text-base">{tx.merchantName}</SheetTitle>
                  <SheetDescription className="truncate">{format(new Date(tx.bookedAt), "EEEE d MMMM yyyy 'at' HH:mm")}</SheetDescription>
                </div>
              </div>
              <div className="flex items-end justify-between gap-3">
                <div>
                  <Money
                    minor={tx.amountMinor}
                    currency={tx.currency}
                    showPlus={tx.amountMinor > 0}
                    colorize={tx.amountMinor > 0 && tx.kind !== 'transfer'}
                    className="text-3xl font-semibold tracking-tight"
                  />
                  {tx.currency !== 'GBP' && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      ≈ <Money minor={tx.baseAmountMinor} /> at an indicative rate
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {tx.status === 'pending' && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-warning/12 px-1.5 py-0.5 text-[11px] font-medium text-warning">
                      <Clock className="size-3" /> Pending
                    </span>
                  )}
                  <KindTag tx={tx} />
                  {tx.isManual && <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">Manual</span>}
                </div>
              </div>
            </SheetHeader>

            {/* Only the details scroll, so the name, amount and close button stay put */}
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-5 pb-[calc(20px+env(safe-area-inset-bottom))] *:shrink-0">
              {tx.needsReview && (
                <div className="flex gap-3 rounded-lg border border-primary/25 bg-primary/8 p-3 text-sm">
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div>
                    <p className="font-medium">Please check this category</p>
                    <p className="mt-0.5 text-muted-foreground">
                      The automatic match was uncertain ({Math.round(tx.confidence * 100)}% confidence). Pick the right category below.
                    </p>
                    <Button size="xs" variant="ghost" className="-ml-2 mt-1" onClick={() => updateTransaction(tx.id, { needsReview: false })}>
                      Looks right — mark as reviewed
                    </Button>
                  </div>
                </div>
              )}

              <section className="flex flex-col gap-3">
                <Label htmlFor="tx-category">Category</Label>
                <CategorySelect id="tx-category" value={tx.categoryId} onChange={onCategory} />
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Checkbox checked={remember} onCheckedChange={(v) => setRemember(v === true)} />
                  Always use this category for “{tx.merchantName}”
                </label>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Sparkles className="size-3" /> {SOURCE_LABEL[tx.categorySource]} · {Math.round(tx.confidence * 100)}% confidence
                </p>
              </section>

              <section className="flex flex-col gap-3">
                <Label>Treat as</Label>
                <Select value={tx.kind} onValueChange={(v) => updateTransaction(tx.id, { kind: v as TransactionKind, needsReview: false })}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {KIND_OPTIONS.map((k) => (
                      <SelectItem key={k.value} value={k.value}>
                        <span className="flex flex-col">
                          <span>{k.label}</span>
                          <span className="text-xs text-muted-foreground">{k.hint}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="flex flex-col divide-y rounded-lg border">
                  <label className="flex items-center justify-between gap-4 p-3">
                    <span>
                      <span className="block text-sm font-medium">Exclude from calculations</span>
                      <span className="block text-xs text-muted-foreground">e.g. a work expense that will be reimbursed</span>
                    </span>
                    <Switch checked={tx.excluded} onCheckedChange={(v) => updateTransaction(tx.id, { excluded: v })} />
                  </label>
                  <label className="flex items-center justify-between gap-4 p-3">
                    <span>
                      <span className="block text-sm font-medium">Personal transaction</span>
                      <span className="block text-xs text-muted-foreground">Turn off for shared or business payments</span>
                    </span>
                    <Switch checked={tx.personal} onCheckedChange={(v) => updateTransaction(tx.id, { personal: v })} />
                  </label>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <Label htmlFor="tx-notes">Notes</Label>
                <Textarea
                  id="tx-notes"
                  value={notes}
                  maxLength={2000}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={saveNotes}
                  placeholder="Add a note…"
                  className="min-h-20 resize-none"
                />
              </section>

              <section>
                <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Details</p>
                <div className="divide-y">
                  <Row label="Account">
                    <span className="inline-flex items-center gap-2">
                      {acc && <BankLogo bank={acc.bank} size="sm" />}
                      {acc ? `${BANKS[acc.bank].name} · ${acc.name}` : 'Deleted account'}
                    </span>
                  </Row>
                  <Row label="Description">
                    <span className="break-words">{tx.description || '—'}</span>
                  </Row>
                  <Row label="Status">{tx.status === 'pending' ? 'Pending — may still change' : 'Completed'}</Row>
                  {pair && (
                    <Row label="Transfer pair">
                      <button className="text-primary hover:underline" onClick={() => openTransaction(pair.id)}>
                        {account(pair.accountId)?.name ?? 'Other account'} →
                      </button>
                    </Row>
                  )}
                  {tx.providerTxId && (
                    <Row label="Bank reference">
                      <button
                        className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground"
                        onClick={() => navigator.clipboard?.writeText(tx.providerTxId ?? '').then(() => toast.success('Copied'))}
                      >
                        {tx.providerTxId.slice(0, 22)}
                        <Copy className="size-3" />
                      </button>
                    </Row>
                  )}
                </div>
              </section>

              {tx.isManual && (
                <Button
                  variant="outline"
                  className={cn('text-destructive hover:text-destructive')}
                  onClick={() => {
                    deleteTransaction(tx.id)
                    openTransaction(null)
                    toast.success('Transaction deleted')
                  }}
                >
                  <Trash2 /> Delete manual transaction
                </Button>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
