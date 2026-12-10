import { lazy, Suspense, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { format, formatDistanceToNowStrict } from 'date-fns'
import {
  Bell,
  CloudOff,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  CircleAlert,
  Cloud,
  CloudUpload,
  HardDrive,
  Landmark,
  LayoutDashboard,
  Eye,
  EyeOff,
  CalendarDays,
  Menu,
  FileUp,
  ListChecks,
  Moon,
  Plus,
  ReceiptText,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  Sparkles,
  Sun,
  Target,
  X,
  type LucideIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { useFinance } from '@/store/financeStore'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { budgetProgress } from '@/domain/finance'
import { useIsDark } from '@/hooks/useTheme'
import { useCategoryLookup } from '@/hooks/useFinanceData'
import { PageSkeleton } from '@/components/common/PageSkeleton'
import { useUI } from '@/store/uiStore'
import { setAmountsHidden, useAmountsHidden } from '@/lib/privacy'
import { photoPosition, useLaraPhoto } from '@/lib/laraPhotos'
import { useAppName } from '@/lib/appName'
import { PULL_THRESHOLD, usePullToRefresh } from '@/hooks/usePullToRefresh'
import { reload, retryOnline } from '@/data/liveSession'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

// Pop-ups load in the background after Lara opens (see preloadScreens), so opening isn't held up by them.
const loadDetail = () => import('@/components/transactions/TransactionDetailSheet')
const loadAdd = () => import('@/components/transactions/AddTransactionDialog')
const loadImport = () => import('@/components/import/ImportStatementDialog')
const TransactionDetailSheet = lazy(() => loadDetail().then((m) => ({ default: m.TransactionDetailSheet })))
const AddTransactionDialog = lazy(() => loadAdd().then((m) => ({ default: m.AddTransactionDialog })))
const ImportStatementDialog = lazy(() => loadImport().then((m) => ({ default: m.ImportStatementDialog })))
export const preloadDialogs = () => Promise.all([loadDetail(), loadAdd(), loadImport()])

// Small per-device UI preferences (not financial data).
const pref = {
  get(key: string) {
    try {
      return localStorage.getItem(`ledgerlight.ui.${key}`)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`ledgerlight.ui.${key}`, value)
    } catch {
      /* ignore */
    }
  },
}

export function Logo({ compact = false }: { compact?: boolean }) {
  const photo = useLaraPhoto()
  const name = useAppName()
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <img src={photo.src} alt="" style={{ objectPosition: photoPosition(photo) }} className="size-8 shrink-0 rounded-[10px] object-cover ring-1 ring-primary/40" draggable={false} />
      {!compact && <span className="truncate text-[17px] font-bold tracking-tight">{name}</span>}
    </div>
  )
}

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  badge?: number
  end?: boolean
}

function SideLink({ item, collapsed }: { item: NavItem; collapsed: boolean }) {
  const Icon = item.icon
  const link = (
    <NavLink
      to={item.to}
      end={item.end ?? item.to === '/'}
      className={({ isActive }) =>
        cn(
          'group relative flex h-10 items-center gap-3 rounded-xl px-3 text-[14px] font-medium transition-colors',
          'text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-foreground',
          isActive && 'bg-sidebar-accent text-foreground',
          collapsed && 'justify-center px-0',
        )
      }
    >
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute top-2 bottom-2 -left-3 w-[3px] rounded-full bg-primary" />}
          <Icon className={cn('size-[18px] shrink-0', isActive ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground')} />
          {!collapsed && <span className="truncate">{item.label}</span>}
          {!!item.badge && (
            <span
              className={cn(
                'rounded-full bg-primary px-1.5 text-[10.5px] font-bold text-primary-foreground tabular',
                collapsed ? 'absolute top-1 right-1 px-1 text-[9px]' : 'ml-auto',
              )}
            >
              {item.badge}
            </span>
          )}
        </>
      )}
    </NavLink>
  )
  if (!collapsed) return link
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{item.label}</TooltipContent>
    </Tooltip>
  )
}

function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const connections = useFinance((s) => s.connections)
  const mode = useFinance((s) => s.mode)
  const userEmail = useFinance((s) => s.userEmail)
  const saving = useFinance((s) => s.saving)
  const openImport = useUI((s) => s.openImport)
  const navigate = useNavigate()
  const location = useLocation()
  const [txOpen, setTxOpen] = useState(true)
  const [cloudCardHidden, setCloudCardHidden] = useState(pref.get('cloudCardHidden') === '1')

  const connectionAlerts = connections.filter((c) => c.status === 'expired' || c.status === 'expiring_soon' || c.status === 'error').length
  const onTransactions = location.pathname.startsWith('/transactions')

  return (
    <aside
      className={cn(
        'hidden h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 md:flex',
        collapsed ? 'w-[72px]' : 'w-[248px]',
      )}
    >
      <div className={cn('flex h-[72px] items-center px-5', collapsed && 'justify-center px-0')}>
        <Logo compact={collapsed} />
      </div>

      <nav className={cn('flex flex-1 flex-col gap-1 overflow-y-auto px-3 pt-2', collapsed && 'px-2')} aria-label="Main">
        <SideLink collapsed={collapsed} item={{ to: '/', label: 'Dashboard', icon: LayoutDashboard }} />
        <SideLink collapsed={collapsed} item={{ to: '/accounts', label: 'Accounts', icon: Landmark, badge: connectionAlerts }} />

        {/* Transactions with sub-items */}
        {collapsed ? (
          <SideLink collapsed item={{ to: '/transactions', label: 'Transactions', icon: ReceiptText }} />
        ) : (
          <div>
            <button
              onClick={() => (onTransactions ? setTxOpen((o) => !o) : (navigate('/transactions'), setTxOpen(true)))}
              className={cn(
                'group flex h-10 w-full items-center gap-3 rounded-xl px-3 text-[14px] font-medium text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-foreground',
                onTransactions && 'text-foreground',
              )}
            >
              <ReceiptText className={cn('size-[18px]', onTransactions ? 'text-foreground' : 'text-muted-foreground')} />
              Transactions
              <ChevronDown className={cn('ml-auto size-4 text-muted-foreground transition-transform', !txOpen && '-rotate-90')} />
            </button>
            {txOpen && (
              <div className="relative ml-[21px] flex flex-col border-l border-sidebar-border py-1 pl-3">
                <SubLink to="/transactions" label="History" active={onTransactions && !location.search.includes('review')} />
                <SubLink to="/transactions?review=1" label="Needs review" active={onTransactions && location.search.includes('review')} />
                <SubLink to="/bills" label="Upcoming bills" active={location.pathname.startsWith('/bills')} />
                <button onClick={() => openImport()} className="h-8 rounded-lg px-2 text-left text-[13px] text-muted-foreground hover:bg-sidebar-accent hover:text-foreground">
                  Import statement
                </button>
              </div>
            )}
          </div>
        )}

        <SideLink collapsed={collapsed} item={{ to: '/analytics', label: 'Analytics', icon: ChartNoAxesCombined }} />
        <SideLink collapsed={collapsed} item={{ to: '/budgets', label: 'Budgets', icon: Target }} />
        <SideLink collapsed={collapsed} item={{ to: '/subscriptions', label: 'Subscriptions', icon: Repeat }} />

        <div className="my-3 h-px bg-sidebar-border" />
        <SideLink collapsed={collapsed} item={{ to: '/assistant', label: 'AI Assistant', icon: Sparkles }} />
        <SideLink collapsed={collapsed} item={{ to: '/settings', label: 'Settings', icon: Settings }} />
      </nav>

      <div className={cn('flex flex-col gap-2 p-3', collapsed && 'px-2')}>
        {mode === 'local' && !collapsed && !cloudCardHidden && (
          <div className="relative rounded-2xl border bg-card p-4">
            <button
              onClick={() => (setCloudCardHidden(true), pref.set('cloudCardHidden', '1'))}
              className="absolute top-3 right-3 flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Hide"
            >
              <X className="size-3.5" />
            </button>
            <span className="flex size-8 items-center justify-center rounded-full bg-foreground text-background">
              <HardDrive className="size-4" />
            </span>
            <p className="mt-3 text-[15px] font-semibold">Back up to the cloud</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Your data is on this computer only. Back it up and connect your banks.</p>
            <Button size="sm" className="mt-3 w-full" onClick={() => navigate('/settings?tab=cloud')}>
              Set up cloud
            </Button>
          </div>
        )}
        {mode === 'live' && (
          <button
            onClick={() => navigate('/settings?tab=cloud')}
            className={cn('flex items-center gap-2 rounded-xl px-3 py-2 text-left text-xs hover:bg-sidebar-accent', collapsed && 'justify-center px-0')}
            title={userEmail ?? 'Cloud'}
          >
            {saving > 0 ? <CloudUpload className="size-4 shrink-0 animate-pulse text-primary" /> : <Cloud className="size-4 shrink-0 text-primary" />}
            {!collapsed && <span className="truncate text-muted-foreground">{saving > 0 ? 'Saving…' : 'All changes saved'}</span>}
          </button>
        )}
        <button
          onClick={onToggle}
          className={cn(
            'flex h-10 items-center gap-3 rounded-xl px-3 text-[14px] font-medium text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-foreground',
            collapsed && 'justify-center px-0',
          )}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {collapsed ? <ChevronsRight className="size-[18px]" /> : <ChevronsLeft className="size-[18px]" />}
          {!collapsed && 'Collapse sidebar'}
        </button>
      </div>
    </aside>
  )
}

function SubLink({ to, label, active }: { to: string; label: string; active: boolean }) {
  const navigate = useNavigate()
  return (
    <button
      onClick={() => navigate(to)}
      className={cn(
        'flex h-8 items-center gap-2 rounded-lg px-2 text-left text-[13px] transition-colors hover:bg-sidebar-accent hover:text-foreground',
        active ? 'font-medium text-foreground' : 'text-muted-foreground',
      )}
    >
      {label}
    </button>
  )
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

interface Alert {
  id: string
  title: string
  detail: string
  to: string
  tone: 'warning' | 'info'
}

function useAlerts(): Alert[] {
  const transactions = useFinance((s) => s.transactions)
  const budgets = useFinance((s) => s.budgets)
  const connections = useFinance((s) => s.connections)
  const settings = useFinance((s) => s.settings)
  const lookup = useCategoryLookup()
  return useMemo(() => {
    const out: Alert[] = []
    for (const c of connections) {
      if (c.status === 'expired') out.push({ id: `c-${c.id}`, title: `${c.bank[0].toUpperCase()}${c.bank.slice(1)} needs reconnecting`, detail: 'Consent has expired — syncing is paused.', to: '/accounts', tone: 'warning' })
      else if (c.status === 'expiring_soon') out.push({ id: `c-${c.id}`, title: `${c.bank[0].toUpperCase()}${c.bank.slice(1)} consent ends soon`, detail: 'Reconnect to keep syncing.', to: '/accounts', tone: 'warning' })
      else if (c.status === 'error' && c.lastSyncError) out.push({ id: `c-${c.id}`, title: 'Sync problem', detail: c.lastSyncError, to: '/accounts', tone: 'warning' })
    }
    const now = new Date()
    for (const b of budgets) {
      const p = budgetProgress(b, transactions, now, settings.budgetWarningPercent, settings.weekStartsOn)
      if (p.state === 'over') out.push({ id: `b-${b.id}`, title: `${lookup(b.categoryId).name} budget exceeded`, detail: `${Math.round(p.percentUsed)}% used this ${b.period === 'monthly' ? 'month' : 'week'}.`, to: '/budgets', tone: 'warning' })
      else if (p.state === 'warning') out.push({ id: `b-${b.id}`, title: `${lookup(b.categoryId).name} budget at ${Math.round(p.percentUsed)}%`, detail: `Warning threshold is ${settings.budgetWarningPercent}%.`, to: '/budgets', tone: 'info' })
    }
    const review = transactions.filter((t) => t.needsReview).length
    if (review) out.push({ id: 'review', title: `${review} transaction${review === 1 ? '' : 's'} to review`, detail: 'Automatic categories that need a quick check.', to: '/transactions?review=1', tone: 'info' })
    return out
  }, [transactions, budgets, connections, settings, lookup])
}

function TopBar() {
  const navigate = useNavigate()
  const isDark = useIsDark()
  const updateSettings = useFinance((s) => s.updateSettings)
  const mode = useFinance((s) => s.mode)
  const userEmail = useFinance((s) => s.userEmail)
  const sampleData = useFinance((s) => s.sampleData)
  const connections = useFinance((s) => s.connections)
  const syncing = useFinance((s) => s.syncing)
  const syncAll = useFinance((s) => s.syncAll)
  const setAddOpen = useUI((s) => s.setAddTransactionOpen)
  const alerts = useAlerts()
  const [q, setQ] = useState('')
  const anySyncing = Object.values(syncing).some(Boolean)
  const lastSync = connections.map((c) => c.lastSyncedAt).filter(Boolean).sort().at(-1)

  const onSync = async () => {
    // No signal: try to reconnect instead of showing a sync error for every bank.
    if (useFinance.getState().mode === 'live' && (useFinance.getState().offlineSince || navigator.onLine === false)) {
      if (!(await retryOnline())) toastStillOffline()
      return
    }
    const results = await syncAll()
    const failed = results.filter((r) => !r.ok)
    if (failed.length) toast.error('Some banks failed to sync', { description: failed[0].message })
    else toast.success('Sync complete', { description: results.reduce((s, r) => s + r.inserted, 0) + ' new transactions' })
  }

  const name = userEmail ? userEmail.split('@')[0] : 'My finances'
  const initials = (userEmail ?? 'Me').slice(0, 2).toUpperCase()

  return (
    <header className="sticky top-0 z-20 flex h-[calc(64px+var(--app-top))] items-center gap-2 border-b border-border/60 bg-background px-4 pt-(--app-top) md:bg-background/85 md:backdrop-blur-md sm:gap-3 sm:px-6 md:h-[72px] md:pt-0 lg:px-8">
      {/* Phones: tapping the logo opens your account settings. */}
      <button
        onClick={() => navigate('/settings?tab=cloud')}
        className="-m-1 rounded-xl p-1 transition-opacity active:opacity-70 md:hidden"
        aria-label="Account and settings"
      >
        <Logo />
      </button>
      <form
        className="relative hidden w-full max-w-[340px] sm:block"
        onSubmit={(e) => {
          e.preventDefault()
          navigate(`/transactions${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
        }}
      >
        <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder='Search, e.g. "tesco over £20"'
          className="h-10 w-full rounded-xl border bg-card pr-3 pl-10 text-sm outline-none placeholder:text-muted-foreground focus:border-primary/50"
          aria-label="Search transactions"
        />
      </form>

      <div className="ml-auto flex items-center gap-2">
        {connections.length > 0 && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button onClick={onSync} disabled={anySyncing} className="flex size-10 items-center justify-center rounded-xl border bg-card text-muted-foreground hover:text-foreground disabled:opacity-60" aria-label="Sync banks">
                <RefreshCw className={cn('size-[18px]', anySyncing && 'animate-spin text-primary')} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{lastSync ? `Synced ${formatDistanceToNowStrict(new Date(lastSync))} ago` : 'Sync banks'}</TooltipContent>
          </Tooltip>
        )}
        <HideAmountsButton />
        <Popover>
          <PopoverTrigger asChild>
            <button className="relative flex size-10 items-center justify-center rounded-xl border bg-card text-muted-foreground hover:text-foreground" aria-label="Notifications">
              <Bell className="size-[18px]" />
              {alerts.length > 0 && <span className="absolute top-2 right-2.5 size-2 rounded-full bg-primary ring-2 ring-card" />}
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0">
            <p className="border-b px-4 py-3 text-sm font-semibold">Notifications</p>
            {alerts.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">You're all caught up.</p>
            ) : (
              <div className="max-h-80 overflow-y-auto py-1">
                {alerts.map((a) => (
                  <button key={a.id} onClick={() => navigate(a.to)} className="flex w-full gap-3 px-4 py-2.5 text-left hover:bg-accent">
                    <CircleAlert className={cn('mt-0.5 size-4 shrink-0', a.tone === 'warning' ? 'text-negative' : 'text-primary')} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{a.title}</span>
                      <span className="block text-xs text-muted-foreground">{a.detail}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </PopoverContent>
        </Popover>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={() => updateSettings({ theme: isDark ? 'light' : 'dark' })}
              className="hidden size-10 sm:flex items-center justify-center rounded-xl border bg-card text-muted-foreground hover:text-foreground"
              aria-label="Toggle theme"
            >
              {isDark ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{isDark ? 'Light theme' : 'Dark theme'}</TooltipContent>
        </Tooltip>
        <button onClick={() => navigate('/settings')} className="hidden size-10 sm:flex items-center justify-center rounded-xl border bg-card text-muted-foreground hover:text-foreground" aria-label="Settings">
          <Settings className="size-[18px]" />
        </button>
        <button
          onClick={() => navigate('/settings?tab=cloud')}
          className="hidden h-10 items-center gap-2.5 rounded-xl border bg-card pr-3.5 pl-1.5 text-left md:flex"
        >
          <span className="flex size-7 items-center justify-center rounded-lg bg-primary text-[11px] font-bold text-primary-foreground">{initials}</span>
          <span className="leading-tight">
            <span className="block max-w-[140px] truncate text-[13px] font-semibold">{name}</span>
            <span className="block text-[11px] text-muted-foreground">{sampleData ? 'Sample data' : mode === 'live' ? 'Cloud sync on' : 'This computer'}</span>
          </span>
        </button>
        <Button className="h-10 rounded-xl px-3 sm:px-4" onClick={() => setAddOpen(true)} aria-label="Add transaction">
          <Plus /> <span className="hidden sm:inline">Add transaction</span>
        </Button>
      </div>
    </header>
  )
}

// ---------------------------------------------------------------------------
// Phone navigation (bottom tab bar + "More" sheet), shown below the md breakpoint
// ---------------------------------------------------------------------------

const TABS = [
  { to: '/', label: 'Home', icon: LayoutDashboard, end: true },
  { to: '/transactions', label: 'Activity', icon: ReceiptText },
  { to: '/accounts', label: 'Accounts', icon: Landmark },
  { to: '/analytics', label: 'Insights', icon: ChartNoAxesCombined },
] as const

function MobileNav() {
  const [more, setMore] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const openImport = useUI((s) => s.openImport)
  const connectionAlerts = useFinance((s) => s.connections.filter((c) => c.status === 'expired' || c.status === 'expiring_soon' || c.status === 'error').length)
  const isDark = useIsDark()
  const updateSettings = useFinance((s) => s.updateSettings)
  const moreActive = ['/bills', '/budgets', '/subscriptions', '/assistant', '/settings'].some((p) => location.pathname.startsWith(p))
  const go = (to: string) => (setMore(false), navigate(to))
  const tabIndex = TABS.findIndex((t) => ('end' in t ? location.pathname === t.to : location.pathname.startsWith(t.to)))
  // The highlight moves the moment you tap; the page itself follows as soon as it's ready.
  const [tapped, setTapped] = useState<number | null>(null)
  useEffect(() => setTapped(null), [location.key])
  const activeIndex = tapped ?? (moreActive ? TABS.length : tabIndex)
  const extra = [
    { label: 'Upcoming bills', icon: CalendarDays, onClick: () => go('/bills') },
    { label: 'Needs review', icon: ListChecks, onClick: () => go('/transactions?review=1') },
    { label: 'Budgets', icon: Target, onClick: () => go('/budgets') },
    { label: 'Subscriptions', icon: Repeat, onClick: () => go('/subscriptions') },
    { label: 'AI Assistant', icon: Sparkles, onClick: () => go('/assistant') },
    { label: 'Import statement', icon: FileUp, onClick: () => (setMore(false), openImport()) },
    { label: isDark ? 'Light theme' : 'Dark theme', icon: isDark ? Sun : Moon, onClick: () => updateSettings({ theme: isDark ? 'light' : 'dark' }) },
    { label: 'Settings', icon: Settings, onClick: () => go('/settings') },
  ]

  return (
    <>
      <nav aria-label="Main" className="glass-tabbar z-30 flex md:hidden" style={{ '--tabs': TABS.length + 1 } as React.CSSProperties}>
        <span aria-hidden className="glass-lens" style={{ '--i': Math.max(0, activeIndex), opacity: activeIndex < 0 ? 0 : 1 } as React.CSSProperties} />
        {TABS.map((t, i) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={'end' in t}
            onClick={() => setTapped(i)}
            className={cn('tab-item relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium', activeIndex === i ? 'active text-primary' : 'text-muted-foreground')}
          >
            <t.icon className="size-[22px]" />
            {t.label}
            {t.to === '/accounts' && connectionAlerts > 0 && <span className="absolute top-2.5 right-[calc(50%-16px)] size-2 rounded-full bg-primary ring-2 ring-background" />}
          </NavLink>
        ))}
        <button
          onClick={() => setMore(true)}
          className={cn('tab-item relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] font-medium', activeIndex === TABS.length ? 'active text-primary' : 'text-muted-foreground')}
        >
          <Menu className="size-[22px]" />
          More
        </button>
      </nav>
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom" className="rounded-t-3xl pb-[calc(16px+env(safe-area-inset-bottom))]">
          <SheetHeader>
            <SheetTitle>More</SheetTitle>
            <SheetDescription className="sr-only">Other pages and actions</SheetDescription>
          </SheetHeader>
          <div className="grid grid-cols-3 gap-2 px-4">
            {extra.map((x) => (
              <button key={x.label} onClick={x.onClick} className="flex flex-col items-center gap-2 rounded-2xl border bg-card px-2 py-4 text-center text-xs font-medium hover:bg-accent">
                <x.icon className="size-5 text-primary" />
                {x.label}
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}

/** True from the first time `open` is, so a pop-up is only built when it's needed (and can still animate closed). */
function useOpenedOnce(open: boolean) {
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  return opened
}

function GlobalDialogs() {
  const detail = useOpenedOnce(useUI((s) => s.openTransactionId !== null))
  const add = useOpenedOnce(useUI((s) => s.addTransactionOpen))
  const importing = useOpenedOnce(useUI((s) => s.importDialog !== null))
  return (
    <>
      <Suspense fallback={null}>{detail && <TransactionDetailSheet />}</Suspense>
      <Suspense fallback={null}>{add && <AddTransactionDialog />}</Suspense>
      <Suspense fallback={null}>{importing && <GlobalImportDialog />}</Suspense>
    </>
  )
}

function GlobalImportDialog() {
  const dialog = useUI((s) => s.importDialog)
  const close = useUI((s) => s.closeImport)
  return <ImportStatementDialog open={!!dialog} onOpenChange={(o) => !o && close()} defaultAccountId={dialog?.accountId} />
}

function HideAmountsButton() {
  const hidden = useAmountsHidden()
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          onClick={() => setAmountsHidden(!hidden)}
          className={cn('flex size-10 items-center justify-center rounded-xl border bg-card text-muted-foreground hover:text-foreground', hidden && 'text-primary')}
          aria-label={hidden ? 'Show amounts' : 'Hide amounts'}
          aria-pressed={hidden}
        >
          {hidden ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
        </button>
      </TooltipTrigger>
      <TooltipContent>{hidden ? 'Show amounts' : 'Hide amounts'}</TooltipContent>
    </Tooltip>
  )
}

/** Pull to refresh: sync connected banks (or reload from the cloud if none are connected). */
async function refreshEverything() {
  const s = useFinance.getState()
  if (s.mode !== 'live') return
  if (s.offlineSince || navigator.onLine === false) {
    if (!(await retryOnline())) return void toastStillOffline()
    return // back online: fresh data loaded and banks refresh automatically
  }
  if (!s.connections.some((c) => c.status !== 'disconnected')) return reload()
  const results = await s.syncAll()
  const failed = results.filter((r) => !r.ok)
  if (failed.length) toast.error('Some banks failed to sync', { description: failed[0].message })
  else {
    const added = results.reduce((n, r) => n + r.inserted, 0)
    toast.success('Up to date', { description: added ? `${added} new transaction${added === 1 ? '' : 's'}` : 'No new transactions' })
  }
}

function toastStillOffline() {
  const since = useFinance.getState().offlineSince
  toast("You're still offline", { description: since ? `Showing your data from ${format(new Date(since), 'd MMM, HH:mm')}.` : undefined })
}

/** Shown while Lara is showing the copy saved on this device because there's no signal. */
function OfflineBanner() {
  const since = useFinance((s) => s.offlineSince)
  const [busy, setBusy] = useState(false)
  if (!since) return null
  return (
    <div role="status" className="sticky top-[calc(64px+var(--app-top))] z-10 flex items-center gap-2 border-b bg-muted px-4 py-2 text-xs md:top-[72px] md:px-6 lg:px-8">
      <CloudOff className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="font-semibold">Offline</span>
        <span className="text-muted-foreground"> · showing your data from {format(new Date(since), 'd MMM, HH:mm')}. Changes are paused.</span>
      </span>
      <button
        disabled={busy}
        onClick={async () => {
          setBusy(true)
          const ok = await retryOnline()
          setBusy(false)
          if (!ok) toastStillOffline()
        }}
        className="shrink-0 rounded-md px-2 py-1 font-semibold text-primary hover:bg-background/60 disabled:opacity-50"
      >
        {busy ? 'Trying…' : 'Try again'}
      </button>
    </div>
  )
}

/** Keeps the drag distance to itself, so pulling redraws only this circle and not the whole page. */
function PullIndicator({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const { pull, refreshing } = usePullToRefresh(scroller, refreshEverything)
  if (!pull && !refreshing) return null
  const ready = pull >= PULL_THRESHOLD
  return (
    <div className="pointer-events-none sticky top-0 z-30 flex h-0 justify-center" aria-hidden={!refreshing}>
      <span
        role={refreshing ? 'status' : undefined}
        aria-label={refreshing ? 'Refreshing' : undefined}
        className="mt-2 flex size-9 items-center justify-center rounded-full border bg-card shadow-lg"
        style={{ transform: `translateY(${Math.max(0, pull - 8)}px)`, opacity: Math.min(1, pull / 40) }}
      >
        <RefreshCw
          className={cn('size-4', ready || refreshing ? 'text-primary' : 'text-muted-foreground', refreshing && 'animate-spin')}
          style={refreshing ? undefined : { transform: `rotate(${pull * 3}deg)` }}
        />
      </span>
    </div>
  )
}

export function AppShell() {
  const mainRef = useRef<HTMLElement>(null)
  const [collapsed, setCollapsed] = useState(() => pref.get('sidebarCollapsed') === '1')
  // Auto-collapse on narrow windows.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)')
    const apply = () => mq.matches && setCollapsed(true)
    apply()
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [])

  return (
    <div className="app-canvas flex h-dvh overflow-hidden bg-background">
      <Sidebar
        collapsed={collapsed}
        onToggle={() =>
          setCollapsed((c) => {
            pref.set('sidebarCollapsed', c ? '0' : '1')
            return !c
          })
        }
      />
      <main ref={mainRef} className="relative min-w-0 flex-1 overflow-y-auto overscroll-y-contain pb-(--tabbar-space) md:pb-0">
        <TopBar />
        <OfflineBanner />
        <PullIndicator scroller={mainRef} />
        <Suspense fallback={<PageSkeleton />}>
          <Outlet />
        </Suspense>
      </main>
      <MobileNav />
      <GlobalDialogs />
    </div>
  )
}
