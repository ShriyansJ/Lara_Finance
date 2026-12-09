import { useEffect, useState } from 'react'
import { format } from 'date-fns'
import { z } from 'zod'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { useUI } from '@/store/uiStore'
import { parseMoneyInput } from '@/lib/money'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { BankLogo } from '@/components/common/BankLogo'
import { CategorySelect } from './CategorySelect'
import type { TransactionKind } from '@/domain/types'

const schema = z.object({
  accountId: z.string().min(1, 'Choose an account'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date'),
  merchantName: z.string().trim().min(1, 'Enter who you paid or who paid you').max(120),
  description: z.string().trim().max(200),
  amount: z.string().refine((v) => {
    const m = parseMoneyInput(v)
    return m !== null && m > 0
  }, 'Enter an amount greater than zero, e.g. 12.50'),
  categoryId: z.string().min(1),
  notes: z.string().max(2000),
})

type Direction = 'out' | 'in'

export function AddTransactionDialog() {
  const open = useUI((s) => s.addTransactionOpen)
  const setOpen = useUI((s) => s.setAddTransactionOpen)
  const accounts = useFinance((s) => s.accounts)
  const add = useFinance((s) => s.addManualTransaction)

  const [direction, setDirection] = useState<Direction>('out')
  const [kind, setKind] = useState<TransactionKind>('expense')
  const [form, setForm] = useState({ accountId: '', date: '', merchantName: '', description: '', amount: '', categoryId: 'other', notes: '' })
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (open) {
      setForm({ accountId: accounts[0]?.id ?? '', date: format(new Date(), 'yyyy-MM-dd'), merchantName: '', description: '', amount: '', categoryId: 'other', notes: '' })
      setDirection('out')
      setKind('expense')
      setErrors({})
    }
  }, [open, accounts])

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = schema.safeParse(form)
    if (!parsed.success) {
      const errs: Record<string, string> = {}
      for (const issue of parsed.error.issues) errs[String(issue.path[0])] = issue.message
      setErrors(errs)
      return
    }
    const minor = parseMoneyInput(form.amount)!
    const [y, m, d] = form.date.split('-').map(Number)
    const when = new Date(y, m - 1, d, 12, 0, 0)
    add({
      accountId: form.accountId,
      bookedAt: when.toISOString(),
      amountMinor: direction === 'out' ? -minor : minor,
      merchantName: form.merchantName.trim(),
      description: form.description.trim() || 'Manual entry',
      categoryId: form.categoryId,
      kind,
      notes: form.notes,
    })
    toast.success('Transaction added')
    setOpen(false)
  }

  const kindOptions: { value: TransactionKind; label: string }[] =
    direction === 'out'
      ? [
          { value: 'expense', label: 'Expense' },
          { value: 'transfer', label: 'Transfer out' },
        ]
      : [
          { value: 'income', label: 'Income' },
          { value: 'refund', label: 'Refund' },
          { value: 'transfer', label: 'Transfer in' },
        ]

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a transaction</DialogTitle>
          <DialogDescription>For cash or anything your bank feed doesn't show. Manual entries are never overwritten by a sync.</DialogDescription>
        </DialogHeader>
        {accounts.length === 0 ? (
          <p className="text-sm text-muted-foreground">Add or connect an account first.</p>
        ) : (
          <form onSubmit={submit} className="grid gap-4" noValidate>
            <ToggleGroup
              type="single"
              variant="outline"
              value={direction}
              onValueChange={(v) => {
                if (!v) return
                setDirection(v as Direction)
                setKind(v === 'out' ? 'expense' : 'income')
              }}
              className="w-full"
            >
              <ToggleGroupItem value="out" className="flex-1">Money out</ToggleGroupItem>
              <ToggleGroupItem value="in" className="flex-1">Money in</ToggleGroupItem>
            </ToggleGroup>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount (account currency)" error={errors.amount} htmlFor="amount">
                <Input id="amount" inputMode="decimal" placeholder="0.00" value={form.amount} onChange={(e) => set('amount')(e.target.value)} aria-invalid={!!errors.amount} />
              </Field>
              <Field label="Date" error={errors.date} htmlFor="date">
                <Input id="date" type="date" value={form.date} max={format(new Date(), 'yyyy-MM-dd')} onChange={(e) => set('date')(e.target.value)} aria-invalid={!!errors.date} />
              </Field>
            </div>
            <Field label={direction === 'out' ? 'Paid to' : 'Received from'} error={errors.merchantName} htmlFor="merchant">
              <Input id="merchant" placeholder="e.g. Local café" value={form.merchantName} onChange={(e) => set('merchantName')(e.target.value)} aria-invalid={!!errors.merchantName} />
            </Field>
            <Field label="Description (optional)" htmlFor="desc">
              <Input id="desc" value={form.description} onChange={(e) => set('description')(e.target.value)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Account" error={errors.accountId}>
                <Select value={form.accountId} onValueChange={set('accountId')}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Account" />
                  </SelectTrigger>
                  <SelectContent>
                    {accounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        <BankLogo bank={a.bank} size="sm" className="size-5" /> {a.name} ({a.currency})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Treat as">
                <Select value={kind} onValueChange={(v) => setKind(v as TransactionKind)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {kindOptions.map((k) => (
                      <SelectItem key={k.value} value={k.value}>
                        {k.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label="Category">
              <CategorySelect value={form.categoryId} onChange={set('categoryId')} />
            </Field>
            <Field label="Notes (optional)" htmlFor="notes">
              <Textarea id="notes" className="min-h-16 resize-none" value={form.notes} onChange={(e) => set('notes')(e.target.value)} />
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Add transaction</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Field({ label, error, htmlFor, children }: { label: string; error?: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
