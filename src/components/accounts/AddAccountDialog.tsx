import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import type { Account, BankId } from '@/domain/types'
import { parseMoneyInput, minorToDecimalString } from '@/lib/money'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { BANK_ORDER, BankLogo, BANKS } from '@/components/common/BankLogo'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import { suggestTrackingSources } from '@/domain/tracking'

const CURRENCIES = ['GBP', 'EUR', 'USD', 'CHF', 'PLN', 'JPY']
const TYPES: { value: Account['type']; label: string }[] = [
  { value: 'current', label: 'Current account' },
  { value: 'savings', label: 'Savings' },
  { value: 'credit_card', label: 'Credit card' },
  { value: 'cash', label: 'Cash' },
]

/**
 * Add or edit an account you manage yourself (filled by CSV imports or manual
 * transactions). Bank-connected accounts arrive in Phase 3.
 */
export function AddAccountDialog({
  open,
  onOpenChange,
  defaultBank = 'manual',
  onCreated,
  editing,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  defaultBank?: BankId
  onCreated?: (a: Account) => void
  editing?: Account | null
}) {
  const addAccount = useFinance((s) => s.addAccount)
  const sampleData = useFinance((s) => s.sampleData)
  const clearSampleData = useFinance((s) => s.clearSampleData)
  const updateAccount = useFinance((s) => s.updateAccount)
  const hasTransactions = useFinance((s) => (editing ? s.transactions.some((t) => t.accountId === editing.id) : false))
  const [bank, setBank] = useState<BankId>(defaultBank)
  const [name, setName] = useState('')
  const [type, setType] = useState<Account['type']>('current')
  const [currency, setCurrency] = useState('GBP')
  const [balance, setBalance] = useState('0.00')
  const [mask, setMask] = useState('')
  const [error, setError] = useState('')
  const [track, setTrack] = useState(false)
  const [sourceId, setSourceId] = useState('')
  const [labels, setLabels] = useState<string[]>([])
  const accounts = useFinance((s) => s.accounts)
  const transactions = useFinance((s) => s.transactions)

  // Connected accounts from the same bank whose transfers can keep this one up to date.
  const suggestions = useMemo(
    () => (open && bank !== 'manual' && type !== 'credit_card' ? suggestTrackingSources({ bank, currency, id: editing?.id }, accounts, transactions) : []),
    [open, bank, type, currency, editing?.id, accounts, transactions],
  )
  const source = suggestions.find((x) => x.account.id === sourceId) ?? null

  useEffect(() => {
    if (!open) return
    setBank(editing?.bank ?? defaultBank)
    setName(editing?.name ?? '')
    setType(editing?.type ?? 'current')
    setCurrency(editing?.currency ?? 'GBP')
    setBalance(editing ? minorToDecimalString(editing.balanceMinor, editing.currency) : '0.00')
    setMask(editing?.mask ?? '')
    setError('')
    setTrack(!!editing?.tracking)
    setSourceId(editing?.tracking?.sourceAccountId ?? '')
    setLabels(editing?.tracking?.labels ?? [])
  }, [open, editing, defaultBank])

  // New savings account with a matching connected account: suggest tracking it.
  useEffect(() => {
    if (!open || editing) return
    const best = suggestions[0]
    setTrack(!!best && type === 'savings')
    setSourceId(best?.account.id ?? '')
    setLabels(best ? best.labels.map((l) => l.label) : [])
  }, [open, editing, suggestions, type])

  const pickSource = (id: string) => {
    setSourceId(id)
    setLabels(suggestions.find((x) => x.account.id === id)?.labels.map((l) => l.label) ?? [])
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const n = name.trim() || `${BANKS[bank].name} ${TYPES.find((t) => t.value === type)!.label}`
    const minor = parseMoneyInput(balance, currency)
    if (minor === null) return setError('Enter the current balance, e.g. 1234.56 (use a minus sign if overdrawn)')
    if (mask && !/^\d{2,4}$/.test(mask)) return setError('Last digits should be 2–4 numbers (optional)')
    const tracking = track && source && labels.length ? { sourceAccountId: source.account.id, labels } : null
    if (track && !tracking) return setError('Pick at least one transfer type to follow, or switch automatic updates off')
    if (editing) {
      const trackingChanged = JSON.stringify(tracking) !== JSON.stringify(editing.tracking ? { sourceAccountId: editing.tracking.sourceAccountId, labels: editing.tracking.labels } : null)
      updateAccount(editing.id, {
        name: n.slice(0, 80),
        type,
        mask: mask || null,
        ...(minor !== editing.balanceMinor ? { balanceMinor: minor } : {}),
        ...(trackingChanged ? { tracking: tracking && { ...tracking, anchorMinor: minor, anchorAt: new Date().toISOString() } } : {}),
      })
      toast.success('Account updated')
    } else {
      const a = addAccount({ bank, name: n, type, currency, balanceMinor: minor, mask: mask || null, tracking })
      toast.success(`${a.name} added`)
      onCreated?.(a)
    }
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit account' : 'Add an account'}</DialogTitle>
          <DialogDescription>
            {editing
              ? 'Update the details or correct the balance.'
              : "For statements you import or cash you track by hand. You'll be able to link it to an Open Banking connection later."}
          </DialogDescription>
        </DialogHeader>
        {sampleData && !editing ? (
          <div className="grid gap-3 text-sm">
            <p className="text-muted-foreground">Sample data is loaded. Remove it first so your real accounts never mix with fictional ones.</p>
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={() => clearSampleData()}>Remove sample data</Button>
            </DialogFooter>
          </div>
        ) : (
        <form onSubmit={save} className="grid gap-4" noValidate>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Bank</Label>
              <Select value={bank} onValueChange={(v) => setBank(v as BankId)} disabled={!!editing}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BANK_ORDER.map((b) => (
                    <SelectItem key={b} value={b}>
                      <BankLogo bank={b} size="sm" className="size-5" /> {b === 'manual' ? 'Other / cash' : BANKS[b].name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label>Type</Label>
              <Select value={type} onValueChange={(v) => setType(v as Account['type'])}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="acc-name">Name</Label>
            <Input id="acc-name" value={name} maxLength={80} placeholder={`e.g. ${BANKS[bank].name === 'Manual' ? 'Cash wallet' : `${BANKS[bank].name} current account`}`} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-[1fr_110px_110px] gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="acc-balance">Current balance</Label>
              <Input id="acc-balance" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label>Currency</Label>
              <Select value={currency} onValueChange={setCurrency} disabled={!!editing && hasTransactions}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="acc-mask">Last digits</Label>
              <Input id="acc-mask" inputMode="numeric" maxLength={4} placeholder="optional" value={mask} onChange={(e) => setMask(e.target.value.replace(/\D/g, ''))} />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">Never enter a full account or card number — the last 4 digits are enough to recognise it.</p>
          {suggestions.length > 0 && (
            <div className="grid gap-3 rounded-lg border bg-muted/30 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <Label htmlFor="acc-track" className="text-sm font-medium">
                    Update the balance automatically
                  </Label>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {BANKS[bank].name} doesn't share this account, but money moving in and out of it shows up on your connected account. Enter today's
                    balance once; transfers after that are added or taken off automatically.
                  </p>
                </div>
                <Switch id="acc-track" checked={track} onCheckedChange={setTrack} />
              </div>
              {track && (
                <>
                  {suggestions.length > 1 && (
                    <div className="grid gap-1.5">
                      <Label>Follow transfers on</Label>
                      <Select value={sourceId} onValueChange={pickSource}>
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Choose an account" />
                        </SelectTrigger>
                        <SelectContent>
                          {suggestions.map((x) => (
                            <SelectItem key={x.account.id} value={x.account.id}>
                              {x.account.name} · {x.account.currency}
                              {x.account.mask ? ` ··${x.account.mask}` : ''} — {x.total} transfers
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  {source && (
                    <div className="grid gap-1.5">
                      <Label>Transfers that belong to this account</Label>
                      <div className="flex flex-wrap gap-x-4 gap-y-2">
                        {source.labels.map((l) => (
                          <label key={l.label} className="flex items-center gap-2 text-xs">
                            <Checkbox
                              checked={labels.includes(l.label)}
                              onCheckedChange={(c) => setLabels((cur) => (c ? [...cur, l.label] : cur.filter((x) => x !== l.label)))}
                            />
                            {l.display} <span className="text-muted-foreground">({l.count})</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Interest paid inside the account can't be seen, so correct the balance now and then — each correction becomes the new starting point.
                  </p>
                </>
              )}
            </div>
          )}
          {error && <p className="text-xs text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">{editing ? 'Save' : 'Add account'}</Button>
          </DialogFooter>
        </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
