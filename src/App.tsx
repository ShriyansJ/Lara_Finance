import { lazy, useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppShell } from '@/components/layout/AppShell'
import { DashboardPage } from '@/pages/DashboardPage'

// Secondary pages load on demand to keep start-up fast.
const TransactionsPage = lazy(() => import('@/pages/TransactionsPage').then((m) => ({ default: m.TransactionsPage })))
const AccountsPage = lazy(() => import('@/pages/AccountsPage').then((m) => ({ default: m.AccountsPage })))
const AnalyticsPage = lazy(() => import('@/pages/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })))
const BudgetsPage = lazy(() => import('@/pages/BudgetsPage').then((m) => ({ default: m.BudgetsPage })))
const SubscriptionsPage = lazy(() => import('@/pages/SubscriptionsPage').then((m) => ({ default: m.SubscriptionsPage })))
const AssistantPage = lazy(() => import('@/pages/AssistantPage').then((m) => ({ default: m.AssistantPage })))
const BillsPage = lazy(() => import('@/pages/BillsPage').then((m) => ({ default: m.BillsPage })))
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
import { useApplyTheme, useIsDark } from '@/hooks/useTheme'
import { LiveGate } from '@/components/auth/LiveGate'
import { startLiveSession } from '@/data/liveSession'
import { useAppNameTitle } from '@/lib/appName'

export default function App() {
  useApplyTheme()
  useAppNameTitle()
  const isDark = useIsDark()
  // Live (cloud) mode: restore the sign-in session and load data from Supabase.
  useEffect(() => {
    void startLiveSession()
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
