import { useEffect, useMemo, useRef, useState } from 'react'
import { format, subMonths } from 'date-fns'
import { ArrowUp, Calculator, ChevronDown, Info, ShieldCheck, Sparkles, Trash2 } from 'lucide-react'
import { useFinance } from '@/store/financeStore'
import { useUI, type ChatMessage } from '@/store/uiStore'
import { useCategoryLookup, useSubscriptions } from '@/hooks/useFinanceData'
import { answerQuestion, monthlySummary, SUGGESTED_QUESTIONS, type AssistantContext } from '@/domain/assistant'
import { PageContainer, PageHeader } from '@/components/common/Page'
import { RichText } from '@/components/common/RichText'
import { Money } from '@/components/common/Money'
import { CategoryIcon } from '@/components/common/CategoryIcon'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { useAppName } from '@/lib/appName'

const uid = () => Math.random().toString(36).slice(2)

function useAssistantContext(): AssistantContext {
  const transactions = useFinance((s) => s.transactions)
  const categories = useFinance((s) => s.categories)
  const budgets = useFinance((s) => s.budgets)
  const settings = useFinance((s) => s.settings)
  const subscriptions = useSubscriptions()
  return useMemo(
    () => ({
      transactions,
      categories,
      budgets,
      subscriptions,
      warningPercent: settings.budgetWarningPercent,
      weekStartsOn: settings.weekStartsOn,
      now: new Date(),
    }),
    [transactions, categories, budgets, subscriptions, settings.budgetWarningPercent, settings.weekStartsOn],
  )
}

export function AssistantPage() {
  const appName = useAppName()
  const ctx = useAssistantContext()
  const aiEnabled = useFinance((s) => s.settings.aiEnabled)
  const chat = useUI((s) => s.chat)
  const pushChat = useUI((s) => s.pushChat)
  const clearChat = useUI((s) => s.clearChat)
  const [input, setInput] = useState('')
  const [thinking, setThinking] = useState(false)
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [chat.length, thinking])

  const ask = (question: string) => {
    const q = question.trim().slice(0, 500)
    if (!q || thinking) return
    pushChat({ id: uid(), role: 'user', text: q, at: new Date().toISOString() })
    setInput('')
    setThinking(true)
    // Short delay so the answer doesn't appear before the question renders.
    setTimeout(() => {
      const answer = answerQuestion(ctx, q)
      pushChat({ id: uid(), role: 'assistant', text: answer.text, answer, at: new Date().toISOString() })
      setThinking(false)
    }, 450)
  }

  return (
    <PageContainer className="h-full max-h-screen pb-4">
      <PageHeader
        title="AI Assistant"
        description="Ask questions about your money in plain English"
        actions={
          chat.length > 0 && (
            <Button variant="ghost" size="sm" onClick={clearChat}>
              <Trash2 /> Clear chat
            </Button>
          )
        }
      />

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="surface flex min-h-[520px] min-w-0 flex-col overflow-hidden">
          <div className="flex items-center gap-2 border-b px-4 py-2.5 text-xs text-muted-foreground">
            <span className="flex size-5 items-center justify-center rounded-md brand-gradient">
              <Sparkles className="size-3 text-white" />
            </span>
            <span className="font-medium text-foreground">Worked out on this device</span>
            <span className="hidden sm:inline">· answers come straight from your transactions, and nothing is sent to an AI service</span>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-5">
            {chat.length === 0 ? (
              <div className="mx-auto flex max-w-xl flex-col items-center gap-5 pt-6 text-center">
                <span className="flex size-12 items-center justify-center rounded-2xl brand-gradient shadow-lg shadow-primary/30">
                  <Sparkles className="size-6 text-white" />
                </span>
                <div>
                  <p className="text-lg font-semibold tracking-tight">What would you like to know?</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Every figure comes from your actual transactions — nothing is estimated or invented. I'll show how each number was worked out.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTED_QUESTIONS.map((q) => (
                    <button
                      key={q}
                      onClick={() => ask(q)}
                      className="rounded-full border bg-background/40 px-3 py-1.5 text-[13px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-foreground"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mx-auto flex max-w-3xl flex-col gap-5">
                {chat.map((m) => (
                  <Message key={m.id} message={m} />
                ))}
                {thinking && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <span className="flex size-7 items-center justify-center rounded-lg brand-gradient">
                      <Sparkles className="size-3.5 animate-pulse text-white" />
                    </span>
                    Analysing your transactions…
                  </div>
                )}
                <div ref={endRef} />
              </div>
            )}
          </div>

          <div className="border-t p-3">
            {chat.length > 0 && (
              <div className="mb-2 flex gap-1.5 overflow-x-auto pb-1">
                {SUGGESTED_QUESTIONS.slice(0, 6).map((q) => (
                  <button
                    key={q}
                    onClick={() => ask(q)}
                    className="shrink-0 rounded-full border px-2.5 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                ask(input)
              }}
              className="flex items-end gap-2 rounded-xl border bg-background/50 p-1.5 focus-within:border-primary/50"
            >
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    ask(input)
                  }
                }}
                maxLength={500}
                rows={1}
                disabled={!aiEnabled}
                placeholder={aiEnabled ? 'e.g. How much did I spend on groceries last month?' : 'The assistant is turned off in Settings'}
                className="max-h-32 min-h-9 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0 dark:bg-transparent"
                aria-label="Ask a question"
              />
              <Button type="submit" size="icon" disabled={!input.trim() || thinking || !aiEnabled} aria-label="Send">
                <ArrowUp />
              </Button>
            </form>
          </div>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <MonthlySummaryCard ctx={ctx} />
          <div className="surface flex gap-3 p-4 text-xs leading-relaxed text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-positive" />
            <p>
              <span className="font-medium text-foreground">Privacy.</span> Your questions are answered on this device. {appName} isn't connected to Claude or any other AI
              service, so your transactions aren't sent to one.
            </p>
          </div>
        </div>
      </div>
    </PageContainer>
  )
}

function Message({ message: m }: { message: ChatMessage }) {
  const [open, setOpen] = useState(false)
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[80%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-primary-foreground">{m.text}</div>
      </div>
    )
  }
  const a = m.answer
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg brand-gradient">
        <Sparkles className="size-3.5 text-white" />
      </span>
      <div className="min-w-0 flex-1 text-sm leading-relaxed text-foreground/90">
        <RichText text={m.text} />
        {a?.rangeLabel && <p className="mt-2 text-xs text-muted-foreground">Period: {a.rangeLabel}</p>}
        {a && a.caveats.length > 0 && (
          <div className="mt-3 flex gap-2 rounded-lg border border-warning/25 bg-warning/[0.06] p-2.5 text-xs text-muted-foreground">
            <Info className="mt-px size-3.5 shrink-0 text-warning" />
            <div className="flex flex-col gap-1">
              {a.caveats.map((c) => (
                <p key={c}>{c}</p>
              ))}
            </div>
          </div>
        )}
        {a && a.calculation.length > 0 && (
          <div className="mt-2">
            <button onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
              <Calculator className="size-3.5" /> How I worked this out
              <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
            </button>
            {open && (
              <ul className="mt-2 ml-5 list-disc space-y-1 text-xs text-muted-foreground">
                {a.calculation.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function MonthlySummaryCard({ ctx }: { ctx: AssistantContext }) {
  const lookup = useCategoryLookup()
  const months = useMemo(() => [1, 2, 3].map((i) => subMonths(ctx.now, i)), [ctx.now])
  const [idx, setIdx] = useState('0')
  const summary = useMemo(() => monthlySummary(ctx, months[Number(idx)]), [ctx, months, idx])
  const max = Math.max(1, ...summary.topCategories.map((c) => c.amount))

  return (
    <div className="surface flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[15px] font-semibold tracking-tight">Monthly summary</p>
          <p className="text-xs text-muted-foreground">Generated automatically</p>
        </div>
        <Select value={idx} onValueChange={setIdx}>
          <SelectTrigger size="sm" className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {months.map((m, i) => (
              <SelectItem key={i} value={String(i)}>
                {format(m, 'MMMM yyyy')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[
          { label: 'Income', v: summary.income, cls: 'text-positive' },
          { label: 'Spent', v: summary.spending, cls: '' },
          { label: 'Saved', v: summary.net, cls: summary.net >= 0 ? 'text-positive' : 'text-negative' },
        ].map((x) => (
          <div key={x.label} className="rounded-lg bg-muted/60 px-2 py-2">
            <p className="text-[11px] text-muted-foreground">{x.label}</p>
            <Money minor={x.v} compact className={cn('text-sm font-semibold', x.cls)} />
          </div>
        ))}
      </div>
      {summary.highlights.length > 0 && (
        <ul className="flex flex-col gap-1.5 text-[13px] text-muted-foreground">
          {summary.highlights.map((h) => (
            <li key={h} className="flex gap-2">
              <span className="mt-2 size-1 shrink-0 rounded-full bg-primary" />
              {h}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">Top categories</p>
        {summary.topCategories.map((c) => {
          const cat = lookup(c.categoryId)
          return (
            <div key={c.categoryId} className="flex items-center gap-2 text-sm">
              <CategoryIcon category={cat} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex justify-between gap-2">
                  <span className="truncate text-[13px]">{cat.name}</span>
                  <Money minor={c.amount} className="text-[13px] font-medium" />
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full" style={{ width: `${(c.amount / max) * 100}%`, backgroundColor: cat.color }} />
                </div>
              </div>
            </div>
          )
        })}
      </div>
      {summary.biggestPurchase && (
        <p className="border-t pt-3 text-xs text-muted-foreground">
          Biggest purchase (excl. rent &amp; bills): <span className="font-medium text-foreground">{summary.biggestPurchase.merchantName}</span> ·{' '}
          <Money minor={-summary.biggestPurchase.baseAmountMinor} className="font-medium text-foreground" />
        </p>
      )}
    </div>
  )
}
