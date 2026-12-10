import { Link } from 'react-router-dom'
import { FileUp, FlaskConical, Landmark } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { useUI } from '@/store/uiStore'
import { EmptyState } from '@/components/common/Page'
import { StatusBanner } from '@/components/common/StatusBanner'
import { Button } from '@/components/ui/button'
import { BalanceOverview } from '@/components/dashboard/BalanceOverview'
import {
  AccountsWidget,
  BudgetTrackerWidget,
  CostAnalysisWidget,
  FinancialHealthWidget,
  InsightWidget,
  SpendingLimitWidget,
  TransactionHistoryWidget,
} from '@/components/dashboard/Widgets'
import { UpcomingBillsWidget } from '@/components/bills/UpcomingBills'

export function DashboardPage() {
  const hasAccounts = useFinance((s) => s.accounts.length > 0)
  const hasTransactions = useFinance((s) => s.transactions.length > 0)
  const openImport = useUI((s) => s.openImport)
  const loadSampleData = useFinance((s) => s.loadSampleData)
  const mode = useFinance((s) => s.mode)

  if (!hasAccounts && !hasTransactions) {
    return (
      <div className="mx-auto flex w-full max-w-[1500px] flex-col gap-4 px-4 py-6 sm:px-6 lg:px-8">
        <div className="surface">
          <EmptyState
            icon={Landmark}
            title="Let's add your first account"
            description={
              mode === 'live'
                ? 'Connect your bank from the Accounts page, import a statement, or add an account to track by hand. Categories and analytics fill in automatically.'
                : 'Import a statement from Monzo, Revolut or Santander, or add an account to track by hand. To connect a bank directly, set up cloud sync in Settings first.'
            }
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => openImport()}>
                  <FileUp /> Import a statement
                </Button>
                <Button variant="outline" asChild>
                  <Link to="/accounts?add=1">Add an account</Link>
                </Button>
                {mode === 'local' && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      try {
                        loadSampleData()
                        toast.success('Sample data loaded', { description: 'Fictional figures for exploring — remove them any time from the banner.' })
                      } catch (e) {
                        toast.error(e instanceof Error ? e.message : 'Could not load sample data')
                      }
                    }}
                  >
                    <FlaskConical /> Explore with sample data
                  </Button>
                )}
              </div>
            }
          />
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto flex w-full max-w-[2400px] flex-col gap-4 px-4 py-6 animate-in fade-in-0 duration-150 sm:px-6 lg:px-8">
      <StatusBanner />
      {/* Two columns on wide screens. Narrower (phones, tablets) the columns dissolve ("contents")
          and the cards stack in this order: balance → accounts → bills → recent → the rest. */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(340px,0.38fr)]">
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-4">
          <div className="order-1 min-w-0">
            <BalanceOverview />
          </div>
          <div className="order-5 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]">
            <SpendingLimitWidget />
            <InsightWidget />
          </div>
          <div className="order-6 grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
            <CostAnalysisWidget />
            <FinancialHealthWidget />
            <BudgetTrackerWidget />
          </div>
        </div>
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-4">
          <div className="order-2 min-w-0">
            <AccountsWidget />
          </div>
          <div className="order-3 min-w-0">
            <UpcomingBillsWidget />
          </div>
          <TransactionHistoryWidget className="order-4 min-w-0 flex-1" />
        </div>
      </div>
    </div>
  )
}
