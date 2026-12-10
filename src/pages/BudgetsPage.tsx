import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { format } from 'date-fns'
import { AlertTriangle, CheckCircle2, MoreHorizontal, Pencil, Plus, Target, Trash2, XCircle } from 'lucide-react'
import { Bar, BarChart, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis } from 'recharts'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { useCategoryLookup } from '@/hooks/useFinanceData'
import { budgetHistory, budgetProgress, type BudgetProgress } from '@/domain/finance'
import type { Budget, BudgetPeriod } from '@/domain/types'
import { formatMoney, parseMoneyInput, minorToDecimalString } from '@/lib/money'
import { PageContainer, PageHeader, EmptyState } from '@/components/common/Page'
import { StatusBanner } from '@/components/common/StatusBanner'
import { Money } from '@/components/common/Money'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { TooltipCard } from '@/components/charts/ChartParts'
import { CategorySelect } from '@/components/transactions/CategorySelect'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

const STATE_META = {
  ok: { label: 'On track', icon: CheckCircle2, text: 'text-positive', bar: '[&>*]:bg-primary [&>*]:cherry-fill' },
  warning: { label: 'Close to limit', icon: AlertTriangle, text: 'text-warning', bar: '[&>*]:bg-warning' },
  over: { label: 'Over budget', icon: XCircle, text: 'text-negative', bar: '[&>*]:bg-negative' },
}

export function BudgetsPage() {
  const budgets = useFinance((s) => s.budgets)
  const transactions = useFinance((s) => s.transactions)
  const settings = useFinance((s) => s.settings)
  const [period, setPeriod] = useState<'all' | BudgetPeriod>('all')
  const [editing, setEditing] = useState<Budget | 'new' | null>(null)
  const now = useMemo(() => new Date(), [])

  const progress = useMemo(
    () =>
      budgets
        .map((b) => budgetProgress(b, transactions, now, settings.budgetWarningPercent, settings.weekStartsOn))
        .sort((a, b) => b.percentUsed - a.percentUsed),
    [budgets, transactions, now, settings.budgetWarningPercent, settings.weekStartsOn],
  )
  const shown = progress.filter((p) => period === 'all' || p.budget.period === period)
  const monthly = progress.filter((p) => p.budget.period === 'monthly')
  const budgeted = monthly.reduce((s, p) => s + p.budget.limitMinor, 0)
  const spent = monthly.reduce((s, p) => s + p.spent, 0)

  return (
    <PageContainer>
      <PageHeader
        title="Budgets"
        description="Spending limits by category — updated automatically as transactions arrive"
        actions={
          <Button size="sm" onClick={() => setEditing('new')}>
            <Plus /> New budget
          </Button>
        }
      />
      <StatusBanner />

      {budgets.length > 0 && (
        <div className="surface grid gap-5 p-5 md:grid-cols-[minmax(0,1fr)_auto]">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-sm text-muted-foreground">{format(now, 'MMMM')} monthly budgets</span>
              <Money minor={spent} className="text-2xl font-semibold" />
              <span className="text-sm text-muted-foreground">
                of <Money minor={budgeted} /> spent
              </span>
            </div>
            <Progress value={budgeted ? Math.min(100, (spent / budgeted) * 100) : 0} className="h-2 [&>*]:cherry-fill" />
            <p className="text-xs text-muted-foreground">
              {budgeted - spent >= 0 ? (
                <>
                  <Money minor={budgeted - spent} /> left across all monthly budgets
                </>
              ) : (
                <>
                  <Money minor={spent - budgeted} /> over across all monthly budgets
                </>
              )}
            </p>
          </div>
          <div className="flex gap-6 text-sm">
            {(['ok', 'warning', 'over'] as const).map((s) => {
              const meta = STATE_META[s]
              const Icon = meta.icon
              return (
                <div key={s}>
                  <p className={cn('flex items-center gap-1 text-xs', meta.text)}>
                    <Icon className="size-3.5" /> {meta.label}
                  </p>
                  <p className="text-xl font-semibold tabular">{progress.filter((p) => p.state === s).length}</p>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between">
        <Tabs value={period} onValueChange={(v) => setPeriod(v as typeof period)}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="monthly">Monthly</TabsTrigger>
            <TabsTrigger value="weekly">Weekly</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="text-xs text-muted-foreground">Warning at {settings.budgetWarningPercent}% · change in Settings</p>
      </div>

      {shown.length === 0 ? (
        <div className="surface">
          <EmptyState
            icon={Target}
            title="No budgets here yet"
            description="Set a monthly or weekly limit for a category, e.g. £100 a month on eating out."
            action={<Button onClick={() => setEditing('new')}>Create a budget</Button>}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {shown.map((p) => (
            <BudgetCard key={p.budget.id} progress={p} onEdit={() => setEditing(p.budget)} />
          ))}
        </div>
      )}

      <BudgetDialog budget={editing} onClose={() => setEditing(null)} />
    </PageContainer>
  )
}

function BudgetCard({ progress: p, onEdit }: { progress: BudgetProgress; onEdit: () => void }) {
  const transactions = useFinance((s) => s.transactions)
  const settings = useFinance((s) => s.settings)
  const deleteBudget = useFinance((s) => s.deleteBudget)
  const lookup = useCategoryLookup()
  const cat = lookup(p.budget.categoryId)
  const meta = STATE_META[p.state]
  const Icon = meta.icon

  const history = useMemo(
    () =>
      budgetHistory(p.budget, transactions, new Date(), 6, settings.budgetWarningPercent, settings.weekStartsOn).map((h) => ({
        label: p.budget.period === 'monthly' ? format(h.range.start, 'MMM') : format(h.range.start, 'd MMM'),
        spent: h.spent,
        state: h.state,
        title: p.budget.period === 'monthly' ? format(h.range.start, 'MMMM yyyy') : `Week of ${format(h.range.start, 'd MMM yyyy')}`,
      })),
    [p.budget, transactions, settings.budgetWarningPercent, settings.weekStartsOn],
  )

  return (
    <div className="surface flex flex-col gap-4 p-4">
      <div className="flex items-center gap-3">
        <CategoryIcon category={cat} />
        <div className="min-w-0 flex-1">
          <Link to={`/transactions?category=${cat.id}`} className="block truncate text-sm font-medium hover:underline">
            {cat.name}
          </Link>
          <p className="text-xs text-muted-foreground">
            {p.budget.period === 'monthly' ? 'Monthly' : 'Weekly'} · {format(p.range.start, 'd MMM')} – {format(p.range.end, 'd MMM')}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Budget options">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                deleteBudget(p.budget.id)
                toast.success(`${cat.name} budget deleted`)
              }}
            >
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <span>
            <Money minor={p.spent} className="text-xl font-semibold" />
            <span className="text-sm text-muted-foreground">
              {' '}
              / <Money minor={p.budget.limitMinor} />
            </span>
          </span>
          <span className={cn('text-sm font-medium tabular', meta.text)}>{Math.round(p.percentUsed)}%</span>
        </div>
        <Progress value={Math.min(100, p.percentUsed)} className={cn('h-2', meta.bar)} />
        <div className="flex items-center justify-between text-xs">
          <span className={cn('inline-flex items-center gap-1 font-medium', meta.text)}>
            <Icon className="size-3.5" /> {meta.label}
          </span>
          <span className="text-muted-foreground">
            {p.remaining >= 0 ? (
              <>
                <Money minor={p.remaining} /> left · <Money minor={p.dailyAllowance} />/day for {p.daysLeft} day{p.daysLeft === 1 ? '' : 's'}
              </>
            ) : (
              <>
                <Money minor={-p.remaining} /> over
              </>
            )}
          </span>
        </div>
      </div>

      <div className="h-[80px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={history} margin={{ top: 4, right: 0, left: 0, bottom: 0 }} barCategoryGap="28%">
            <XAxis dataKey="label" tick={{ fill: 'var(--muted-foreground)', fontSize: 10 }} tickLine={false} axisLine={false} height={20} interval={0} />
            <ReferenceLine y={p.budget.limitMinor} stroke="var(--muted-foreground)" strokeDasharray="3 3" strokeOpacity={0.7} />
            <Tooltip
              cursor={{ fill: 'var(--accent)', opacity: 0.4 }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const h = payload[0].payload as (typeof history)[number]
                return <TooltipCard title={h.title} rows={[{ label: 'Spent', value: h.spent }]} footer={`Limit ${formatMoney(p.budget.limitMinor)}`} />
              }}
            />
            <Bar isAnimationActive={false} dataKey="spent" radius={[3, 3, 0, 0]} maxBarSize={22}>
              {history.map((h, i) => (
                <Cell
                  key={i}
                  fill={h.state === 'over' ? 'var(--negative)' : h.state === 'warning' ? 'var(--warning)' : 'var(--series-spend)'}
                  opacity={i === history.length - 1 ? 1 : 0.55}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="-mt-2 text-[11px] text-muted-foreground">History · last 6 {p.budget.period === 'monthly' ? 'months' : 'weeks'} · dashed line = limit</p>
    </div>
  )
}

function BudgetDialog({ budget, onClose }: { budget: Budget | 'new' | null; onClose: () => void }) {
  const budgets = useFinance((s) => s.budgets)
  const upsert = useFinance((s) => s.upsertBudget)
  const lookup = useCategoryLookup()
  const editing = budget && budget !== 'new' ? budget : null
  const [categoryId, setCategoryId] = useState('eating_out')
  const [period, setPeriod] = useState<BudgetPeriod>('monthly')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState('')
  const [lastKey, setLastKey] = useState<string | null>(null)

  // Reset the form whenever a different budget (or "new") is opened.
  const key = budget === null ? null : editing ? editing.id : 'new'
  if (key !== lastKey) {
    setLastKey(key)
    setCategoryId(editing?.categoryId ?? 'eating_out')
    setPeriod(editing?.period ?? 'monthly')
    setAmount(editing ? minorToDecimalString(editing.limitMinor) : '')
    setError('')
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    const minor = parseMoneyInput(amount)
    if (minor === null || minor <= 0) return setError('Enter a limit greater than zero, e.g. 100')
    if (minor > 100_000_000) return setError('That limit looks too large')
    const cat = lookup(categoryId)
    if (cat.group !== 'spending') return setError('Budgets can only be set for spending categories')
    const clash = budgets.find((b) => b.categoryId === categoryId && b.period === period && b.id !== editing?.id)
    if (clash) return setError(`You already have a ${period} ${cat.name} budget`)
    upsert({ id: editing?.id, categoryId, period, limitMinor: minor })
    toast.success(editing ? 'Budget updated' : `${cat.name} budget created`)
    onClose()
  }

  return (
    <Dialog open={budget !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit budget' : 'New budget'}</DialogTitle>
          <DialogDescription>Progress is calculated from your transactions, minus refunds. Transfers never count.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="grid gap-4" noValidate>
          <div className="grid gap-1.5">
            <Label>Category</Label>
            <CategorySelect value={categoryId} onChange={setCategoryId} />
          </div>
          <div className="grid gap-1.5">
            <Label>Period</Label>
            <ToggleGroup type="single" variant="outline" value={period} onValueChange={(v) => v && setPeriod(v as BudgetPeriod)} className="w-full">
              <ToggleGroupItem value="monthly" className="flex-1">Monthly</ToggleGroupItem>
              <ToggleGroupItem value="weekly" className="flex-1">Weekly</ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="limit">Limit (GBP)</Label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-muted-foreground">£</span>
              <Input id="limit" inputMode="decimal" className="pl-7" placeholder="100.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!error} />
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">{editing ? 'Save changes' : 'Create budget'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
