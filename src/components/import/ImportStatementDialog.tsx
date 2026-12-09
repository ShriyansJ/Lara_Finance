import { useEffect, useMemo, useRef, useState } from 'react'
import { format } from 'date-fns'
import { AlertTriangle, CheckCircle2, FileSpreadsheet, FileUp, Info, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import type { ImportSource } from '@/domain/types'
import {
  buildPreview,
  decodeStatement,
  readStatement,
  SOURCE_LABEL,
  type ColumnMapping,
  type DateFormat,
  type ParsedTable,
} from '@/lib/csvImport'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { BankLogo } from '@/components/common/BankLogo'
import { Money } from '@/components/common/Money'
import { AddAccountDialog } from '@/components/accounts/AddAccountDialog'
import { cn } from '@/lib/utils'

const MAX_FILE_BYTES = 10 * 1024 * 1024
const NONE = '__none'

interface Loaded {
  fileName: string
  table: ParsedTable
  source: ImportSource
  mapping: ColumnMapping
}

export function ImportStatementDialog({
  open,
  onOpenChange,
  defaultAccountId,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  defaultAccountId?: string
}) {
  const accounts = useFinance((s) => s.accounts)
  const importStatement = useFinance((s) => s.importStatement)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [accountId, setAccountId] = useState<string>('')
  const [fileError, setFileError] = useState<string | null>(null)
  const [addAccountOpen, setAddAccountOpen] = useState(false)
  const [result, setResult] = useState<{ inserted: number; duplicates: number; balanceUpdated: boolean; hadBalance: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const account = accounts.find((a) => a.id === accountId)

  useEffect(() => {
    if (open) setAccountId(defaultAccountId ?? '')
  }, [open, defaultAccountId])

  const reset = () => {
    setLoaded(null)
    setFileError(null)
    setResult(null)
    setAccountId(defaultAccountId ?? '')
    if (inputRef.current) inputRef.current.value = ''
  }

  const onFile = async (file: File | undefined) => {
    setFileError(null)
    setResult(null)
    if (!file) return
    if (file.size > MAX_FILE_BYTES) return setFileError('That file is larger than 10 MB — is it the right statement?')
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) return setFileError('Choose a .csv or .txt statement file. For Excel files, save as CSV first.')
    try {
      const text = decodeStatement(await file.arrayBuffer())
      const { table, source, mapping } = readStatement(text)
      if (!table.rows.length) return setFileError("Couldn't find any transactions in that file.")
      setLoaded({ fileName: file.name, table, source, mapping })
      if (!accountId) {
        const bank = source === 'monzo_csv' ? 'monzo' : source === 'revolut_csv' ? 'revolut' : source === 'santander_txt' ? 'santander' : null
        const guess = accounts.find((a) => a.bank === bank && !a.connectionId) ?? accounts.find((a) => a.bank === bank)
        if (guess) setAccountId(guess.id)
      }
    } catch {
      setFileError("That file couldn't be read. Make sure it's a CSV or text statement exported from your bank.")
    }
  }

  const preview = useMemo(() => {
    if (!loaded || !account) return null
    return buildPreview(loaded.table, loaded.mapping, loaded.source, account.id, account.currency)
  }, [loaded, account])

  const stats = useMemo(() => {
    if (!preview) return null
    const valid = preview.filter((r) => r.ok)
    const errors = preview.filter((r) => !r.ok && !r.skipped)
    const skipped = preview.filter((r) => r.skipped)
    const dates = valid.map((r) => r.tx!.bookedAt).sort()
    const withBalance = valid.filter((r) => r.balanceMinor !== undefined).sort((a, b) => a.tx!.bookedAt.localeCompare(b.tx!.bookedAt))
    return {
      valid,
      errors,
      skipped,
      from: dates[0],
      to: dates[dates.length - 1],
      moneyIn: valid.reduce((s, r) => s + Math.max(0, r.tx!.amountMinor), 0),
      moneyOut: valid.reduce((s, r) => s + Math.min(0, r.tx!.amountMinor), 0),
      latestBalance: withBalance.length ? { minor: withBalance[withBalance.length - 1].balanceMinor!, at: withBalance[withBalance.length - 1].tx!.bookedAt } : undefined,
    }
  }, [preview])

  const setMapping = (patch: Partial<ColumnMapping>) => setLoaded((l) => (l ? { ...l, mapping: { ...l.mapping, ...patch } } : l))

  const doImport = () => {
    if (!loaded || !account || !stats || !stats.valid.length) return
    try {
      const r = importStatement({
        accountId: account.id,
        source: loaded.source,
        fileName: loaded.fileName,
        rowCount: loaded.table.rows.length,
        rows: stats.valid.map((v) => v.tx!),
        latestBalance: stats.latestBalance,
      })
      setResult({ ...r, hadBalance: !!stats.latestBalance })
      toast.success(r.inserted ? `Imported ${r.inserted} transactions` : 'Nothing new to import', {
        description: r.duplicates ? `${r.duplicates} were already in your history and were skipped.` : undefined,
      })
    } catch (e) {
      toast.error('Import failed', { description: e instanceof Error ? e.message : undefined })
    }
  }

  const cols = loaded?.table.headers ?? []
  const colSelect = (label: string, key: keyof ColumnMapping, optional = true) => (
    <div className="grid gap-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      <Select value={(loaded?.mapping[key] as string | undefined) || NONE} onValueChange={(v) => setMapping({ [key]: v === NONE ? undefined : v })}>
        <SelectTrigger size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {optional && <SelectItem value={NONE}>— none —</SelectItem>}
          {cols.filter(Boolean).map((c) => (
            <SelectItem key={c} value={c}>
              {c}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          if (!o) reset()
          onOpenChange(o)
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Import a bank statement</DialogTitle>
            <DialogDescription>
              Works with Monzo and Revolut CSV exports, Santander's text download, and most other banks' CSV files. Importing the same file twice never creates
              duplicates.
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="size-10 text-positive" />
              <p className="text-lg font-semibold">
                {result.inserted} new transaction{result.inserted === 1 ? '' : 's'} imported
              </p>
              <p className="max-w-md text-sm text-muted-foreground">
                {result.duplicates > 0 && `${result.duplicates} already existed and were skipped. `}
                {result.balanceUpdated && 'The account balance was updated from the statement. '}
                {!result.hadBalance && "This file doesn't include a balance, so set the account's current balance in Accounts → ⋯ → Edit. "}
                Categories were assigned automatically — anything uncertain is marked “Needs review”. You can undo this import from Settings → Data.
              </p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={reset}>
                  Import another file
                </Button>
                <Button onClick={() => (reset(), onOpenChange(false))}>Done</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              {/* Step 1: file */}
              <button
                type="button"
                onClick={() => inputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  void onFile(e.dataTransfer.files[0])
                }}
                className={cn(
                  'flex items-center gap-4 rounded-xl border border-dashed p-4 text-left transition-colors hover:border-primary/50 hover:bg-accent/40',
                  loaded && 'border-solid',
                )}
              >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  {loaded ? <FileSpreadsheet className="size-5" /> : <FileUp className="size-5" />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{loaded ? loaded.fileName : 'Choose a statement file'}</span>
                  <span className="block text-xs text-muted-foreground">
                    {loaded ? `${SOURCE_LABEL[loaded.source]} · ${loaded.table.rows.length} rows · click to change` : '.csv or .txt · or drag it here'}
                  </span>
                </span>
              </button>
              <input ref={inputRef} type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
              {fileError && <p className="text-sm text-destructive">{fileError}</p>}

              {loaded && (
                <>
                  {/* Step 2: account */}
                  <div className="grid gap-1.5">
                    <Label>Import into account</Label>
                    <Select
                      value={accountId || undefined}
                      onValueChange={(v) => (v === '__new' ? setAddAccountOpen(true) : setAccountId(v))}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Choose an account" />
                      </SelectTrigger>
                      <SelectContent>
                        {accounts.map((a) => (
                          <SelectItem key={a.id} value={a.id}>
                            <BankLogo bank={a.bank} size="sm" className="size-5" /> {a.name} ({a.currency})
                          </SelectItem>
                        ))}
                        {accounts.length > 0 && <SelectSeparator />}
                        <SelectItem value="__new">
                          <Plus className="size-4" /> Add a new account…
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Step 3: column mapping for unknown formats */}
                  {loaded.source === 'generic_csv' && (
                    <div className="flex flex-col gap-3 rounded-xl border p-3">
                      <p className="flex items-center gap-1.5 text-sm font-medium">
                        <Info className="size-4 text-primary" /> Match the columns in your file
                      </p>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {colSelect('Date', 'date', false)}
                        {colSelect('Merchant / payee', 'merchant', false)}
                        {colSelect('Description', 'description')}
                        {colSelect('Amount (signed)', 'amount')}
                        {colSelect('Money in', 'moneyIn')}
                        {colSelect('Money out', 'moneyOut')}
                        {colSelect('Balance', 'balance')}
                        {colSelect('Currency', 'currency')}
                        <div className="grid gap-1">
                          <Label className="text-xs text-muted-foreground">Date format</Label>
                          <Select value={loaded.mapping.dateFormat} onValueChange={(v) => setMapping({ dateFormat: v as DateFormat })}>
                            <SelectTrigger size="sm" className="w-full">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="dmy">Day/Month/Year (UK)</SelectItem>
                              <SelectItem value="ymd">Year-Month-Day</SelectItem>
                              <SelectItem value="mdy">Month/Day/Year (US)</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Checkbox checked={!!loaded.mapping.invertAmounts} onCheckedChange={(v) => setMapping({ invertAmounts: v === true })} />
                        My bank shows spending as positive numbers (flip the sign)
                      </label>
                    </div>
                  )}

                  {/* Step 4: preview */}
                  {!account && <p className="text-sm text-muted-foreground">Choose an account to see a preview.</p>}
                  {stats && preview && (
                    <div className="flex flex-col gap-3">
                      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                        <Stat label="Ready to import" value={String(stats.valid.length)} />
                        <Stat label="Date range" value={stats.from ? `${format(new Date(stats.from), 'd MMM yy')} – ${format(new Date(stats.to), 'd MMM yy')}` : '—'} />
                        <Stat label="Money in" value={<Money minor={stats.moneyIn} currency={account!.currency} />} />
                        <Stat label="Money out" value={<Money minor={-stats.moneyOut} currency={account!.currency} />} />
                      </div>
                      {(stats.errors.length > 0 || stats.skipped.length > 0) && (
                        <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning/[0.06] p-3 text-xs">
                          <AlertTriangle className="size-4 shrink-0 text-warning" />
                          <div className="flex flex-col gap-0.5 text-muted-foreground">
                            {stats.errors.length > 0 && (
                              <p>
                                <span className="font-medium text-foreground">{stats.errors.length} row(s) can't be read</span> and will be left out — e.g. line{' '}
                                {stats.errors[0].line}: {stats.errors[0].error}
                              </p>
                            )}
                            {stats.skipped.length > 0 && (
                              <p>
                                {stats.skipped.length} row(s) skipped on purpose (declined/reverted payments, zero amounts or other currencies).
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                      <div className="overflow-hidden rounded-lg border">
                        <table className="w-full text-xs">
                          <thead className="bg-muted/50 text-left text-muted-foreground">
                            <tr>
                              <th className="px-3 py-2 font-medium">Date</th>
                              <th className="px-3 py-2 font-medium">Merchant</th>
                              <th className="px-3 py-2 text-right font-medium">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {stats.valid.slice(0, 6).map((r) => (
                              <tr key={r.line}>
                                <td className="px-3 py-1.5 whitespace-nowrap text-muted-foreground">{format(new Date(r.tx!.bookedAt), 'd MMM yyyy')}</td>
                                <td className="max-w-[260px] truncate px-3 py-1.5">
                                  {r.tx!.merchantName}
                                  {r.tx!.status === 'pending' && <span className="ml-1.5 text-warning">pending</span>}
                                </td>
                                <td className="px-3 py-1.5 text-right">
                                  <Money minor={r.tx!.amountMinor} currency={r.tx!.currency} colorize={r.tx!.amountMinor > 0} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {stats.valid.length > 6 && <p className="border-t px-3 py-1.5 text-[11px] text-muted-foreground">…and {stats.valid.length - 6} more</p>}
                      </div>
                      {stats.latestBalance && (
                        <p className="text-xs text-muted-foreground">
                          Closing balance in this file: <Money minor={stats.latestBalance.minor} currency={account!.currency} className="font-medium text-foreground" /> — it
                          will update the account balance if it's newer than the current one.
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {!result && (
            <DialogFooter>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={doImport} disabled={!stats || stats.valid.length === 0}>
                Import {stats?.valid.length ? `${stats.valid.length} transactions` : ''}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      <AddAccountDialog
        open={addAccountOpen}
        onOpenChange={setAddAccountOpen}
        defaultBank={loaded?.source === 'monzo_csv' ? 'monzo' : loaded?.source === 'revolut_csv' ? 'revolut' : loaded?.source === 'santander_txt' ? 'santander' : 'manual'}
        onCreated={(a) => setAccountId(a.id)}
      />
    </>
  )
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/50 px-3 py-2">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className="truncate font-medium">{value}</p>
    </div>
  )
}
