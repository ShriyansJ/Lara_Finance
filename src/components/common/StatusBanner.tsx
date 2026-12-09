import { FlaskConical, X } from 'lucide-react'
import { toast } from 'sonner'
import { useFinance } from '@/store/financeStore'
import { Button } from '@/components/ui/button'

/**
 * Keeps non-real figures from ever being mistaken for real money:
 *  - the optional fictional sample data
 *  - accounts connected to a provider's TEST bank (sandbox)
 */
export function StatusBanner() {
  const sampleData = useFinance((s) => s.sampleData)
  const clearSampleData = useFinance((s) => s.clearSampleData)
  const sandboxConnected = useFinance(
    (s) => s.mode === 'live' && s.bankServer?.environment === 'sandbox' && s.connections.some((c) => c.status !== 'disconnected'),
  )
  if (sampleData) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-warning/30 bg-warning/[0.08] px-4 py-2.5 text-sm">
        <FlaskConical className="size-4 shrink-0 text-warning" />
        <span className="font-semibold text-warning">Sample data</span>
        <span className="text-muted-foreground">Everything shown is fictional, for exploring the app. It isn't your money and is never uploaded.</span>
        <Button
          size="sm"
          variant="outline"
          className="ml-auto h-8 rounded-lg"
          onClick={() => {
            clearSampleData()
            toast.success('Sample data removed', { description: 'The app is blank and ready for your real data.' })
          }}
        >
          <X /> Remove sample data
        </Button>
      </div>
    )
  }
  if (sandboxConnected) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-warning/25 bg-warning/[0.07] px-4 py-2.5 text-sm">
        <FlaskConical className="size-4 shrink-0 text-warning" />
        <span className="font-medium text-warning">Sandbox connection</span>
        <span className="text-muted-foreground">Bank-connected accounts use a provider test bank — their balances and transactions are test data, not your real money.</span>
      </div>
    )
  }
  return null
}
