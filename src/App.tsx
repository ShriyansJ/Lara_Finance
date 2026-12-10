import { lazy, useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppShell, preloadDialogs } from '@/components/layout/AppShell'
import { DashboardPage } from '@/pages/DashboardPage'
import { useApplyTheme, useIsDark } from '@/hooks/useTheme'
import { LiveGate } from '@/components/auth/LiveGate'
import { startLiveSession } from '@/data/liveSession'
import { useAppNameTitle } from '@/lib/appName'

// Secondary pages load on demand to keep start-up fast…
const loadTransactions = () => import('@/pages/TransactionsPage').then((m) => ({ default: m.TransactionsPage }))
const loadAccounts = () => import('@/pages/AccountsPage').then((m) => ({ default: m.AccountsPage }))
const loadAnalytics = () => import('@/pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
const loadBudgets = () => import('@/pages/BudgetsPage').then((m) => ({ default: m.BudgetsPage }))
const loadSubscriptions = () => import('@/pages/SubscriptionsPage').then((m) => ({ default: m.SubscriptionsPage }))
const loadAssistant = () => import('@/pages/AssistantPage').then((m) => ({ default: m.AssistantPage }))
const loadBills = () => import('@/pages/BillsPage').then((m) => ({ default: m.BillsPage }))
const loadSettings = () => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
const TransactionsPage = lazy(loadTransactions)
const AccountsPage = lazy(loadAccounts)
const AnalyticsPage = lazy(loadAnalytics)
const BudgetsPage = lazy(loadBudgets)
const SubscriptionsPage = lazy(loadSubscriptions)
const AssistantPage = lazy(loadAssistant)
const BillsPage = lazy(loadBills)
const SettingsPage = lazy(loadSettings)

/** …then quietly once Lara has opened, most used first, so switching tabs never waits for one. */
async function preloadScreens() {
  for (const load of [loadTransactions, loadAccounts, preloadDialogs, loadAnalytics, loadBills, loadBudgets, loadSubscriptions, loadSettings, loadAssistant]) {
    await new Promise<void>((r) => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 2000 }) : setTimeout(r, 60)))
    await load().catch(() => undefined) // no signal: it loads when you open it
  }
}

export default function App() {
  useApplyTheme()
  useAppNameTitle()
  const isDark = useIsDark()
  // Live (cloud) mode: restore the sign-in session and load data from Supabase.
  useEffect(() => {
    void startLiveSession()
    const timer = setTimeout(() => void preloadScreens(), 1200)
    return () => clearTimeout(timer)
  }, [])

  return (
    <TooltipProvider delayDuration={250}>
      {/* HashRouter works identically inside Tauri (file/asset URLs) and on a web host. */}
      <HashRouter>
        <LiveGate>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="transactions" element={<TransactionsPage />} />
            <Route path="bills" element={<BillsPage />} />
            <Route path="accounts" element={<AccountsPage />} />
            <Route path="analytics" element={<AnalyticsPage />} />
            <Route path="budgets" element={<BudgetsPage />} />
            <Route path="subscriptions" element={<SubscriptionsPage />} />
            <Route path="assistant" element={<AssistantPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        </LiveGate>
      </HashRouter>
      <Toaster
        theme={isDark ? 'dark' : 'light'}
        position="bottom-right"
        richColors
        closeButton
        mobileOffset={{ bottom: 'calc(var(--tabbar-h) + var(--tabbar-bottom) + 10px)', left: '12px', right: '12px' }}
      />
    </TooltipProvider>
  )
}
