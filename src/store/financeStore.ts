import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type {
  Account,
  BalanceTracking,
  BankConnection,
  Budget,
  Category,
  DataMode,
  ImportBatch,
  ImportSource,
  MerchantRule,
  SubscriptionOverride,
  Transaction,
  TransactionKind,
  UserSettings,
} from '@/domain/types'
import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_ID, LIME_DEFAULT_COLORS, PREVIOUS_DEFAULT_COLORS } from '@/domain/categories'
import { importProviderTransactions, type ProviderTransaction } from '@/domain/pipeline'
import { categorise, merchantKey } from '@/domain/categorize'
import { detectInternalTransfers } from '@/domain/finance'
import { applyBalanceTracking } from '@/domain/tracking'
import { toBaseMinor } from '@/lib/fx'
import type { BankServerStatus } from '@/data/bankApi'
import { generateDemoData } from '@/data/demo/seed'

/**
 * Application store.
 *
 * Components only ever talk to this store (selectors + actions), never to
 * storage or APIs directly.
 *
 *  - LOCAL mode (default): your data on this computer only (app storage).
 *  - LIVE mode: your real data in Supabase. Every change made through these
 *    actions is detected and saved automatically by `data/liveSession.ts`.
 *    Real financial data is never written to local storage.
 */

export const DEFAULT_SETTINGS: UserSettings = {
  theme: 'dark',
  baseCurrency: 'GBP',
  weekStartsOn: 1,
  syncIntervalHours: 6,
  autoSync: true,
  aiEnabled: true,
  aiShareMerchantNames: true,
  aiAutoCategorise: true,
  budgetWarningPercent: 80,
  reviewThreshold: 0.6,
}

export interface SyncOutcome {
  ok: boolean
  inserted: number
  updated: number
  unchanged: number
  message: string
}

export interface ManualTransactionInput {
  accountId: string
  bookedAt: string
  amountMinor: number
  merchantName: string
  description: string
  categoryId: string
  kind: TransactionKind
  notes: string
}

export type LiveStatus = 'off' | 'signed_out' | 'loading' | 'ready' | 'error'

export interface NewAccountInput {
  bank: Account['bank']
  name: string
  type: Account['type']
  currency: string
  balanceMinor: number
  mask: string | null
  /** Follow savings transfers on a connected account (anchored at balanceMinor, now). */
  tracking?: Omit<BalanceTracking, 'anchorMinor' | 'anchorAt'> | null
}

export interface StatementImportInput {
  accountId: string
  source: ImportSource
  fileName: string
  rowCount: number
  rows: ProviderTransaction[]
  /** Closing balance from the statement (latest row), if the file has one. */
  latestBalance?: { minor: number; at: string }
}

export interface StatementImportResult {
  inserted: number
  duplicates: number
  batchId: string | null
  balanceUpdated: boolean
}

interface FinanceData {
  mode: DataMode
  initialised: boolean
  connections: BankConnection[]
  accounts: Account[]
  importBatches: ImportBatch[]
  transactions: Transaction[]
  categories: Category[]
  rules: MerchantRule[]
  budgets: Budget[]
  subscriptionOverrides: SubscriptionOverride[]
  settings: UserSettings
  /** True while the fictional sample data is loaded (never mixed with real data, never uploaded). */
  sampleData: boolean
}

interface FinanceActions {
  /** Replace everything in memory (used when moving between this computer and the cloud). */
  resetToEmpty: (mode: DataMode) => void
  /** Load clearly-labelled fictional data to explore the app (only when there's no real data). */
  loadSampleData: () => void
  clearSampleData: () => void
  deleteAllData: () => void

  updateTransaction: (id: string, patch: Partial<Pick<Transaction, 'notes' | 'excluded' | 'personal' | 'kind' | 'needsReview' | 'merchantName'>>) => void
  setTransactionCategory: (id: string, categoryId: string, opts: { remember: boolean; applyToPast: boolean }) => number
  addManualTransaction: (input: ManualTransactionInput) => void
  deleteTransaction: (id: string) => void

  addCategory: (c: Omit<Category, 'id' | 'isDefault'>) => void
  updateCategory: (id: string, patch: Partial<Omit<Category, 'id' | 'isDefault'>>) => void
  deleteCategory: (id: string) => void
  deleteRule: (id: string) => void

  upsertBudget: (b: Omit<Budget, 'id' | 'createdAt'> & { id?: string }) => void
  deleteBudget: (id: string) => void

  setSubscriptionOverride: (o: SubscriptionOverride) => void
  clearSubscriptionOverride: (merchantKey: string) => void

  updateAccount: (id: string, patch: Partial<Pick<Account, 'name' | 'includeInTotals' | 'balanceMinor' | 'type' | 'mask' | 'tracking'>>) => void
  addAccount: (input: NewAccountInput) => Account
  deleteAccount: (id: string) => void
  importStatement: (input: StatementImportInput) => StatementImportResult
  undoImport: (batchId: string) => number
  /** `refresh: false` when syncing several banks: the caller loads the results once at the end. */
  syncConnection: (connectionId: string, opts?: { refresh?: boolean }) => Promise<SyncOutcome>
  syncAll: () => Promise<SyncOutcome[]>
  reauthoriseConnection: (connectionId: string) => Promise<SyncOutcome>
  disconnectConnection: (connectionId: string, deleteData: boolean) => Promise<void>

  updateSettings: (patch: Partial<UserSettings>) => void
}

interface SessionState {
  syncing: Record<string, boolean>
  liveStatus: LiveStatus
  liveError: string | null
  userEmail: string | null
  /** Number of change batches currently being saved to the cloud. */
  saving: number
  /** Which Open Banking provider the server is set up for (live mode), or null if none. */
  bankServer: BankServerStatus | null
  /** Set while showing the copy saved on this device because the cloud can't be reached (ISO time of that copy). */
  offlineSince: string | null
  /** Cloud mode: showing this device's saved copy for a moment while the latest data loads (read-only until then). */
  catchingUp: boolean
}

export type FinanceStore = FinanceData & FinanceActions & SessionState

/** Database ids are UUIDs. */
export const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16))

/** Short readable ids (custom category slugs). */
const uid = (prefix: string) =>
  `${prefix}_${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 12) : Math.random().toString(36).slice(2, 14)}`

const nowIso = () => new Date().toISOString()

function emptyData(settings: UserSettings = DEFAULT_SETTINGS): FinanceData {
  return {
    mode: 'local',
    initialised: true,
    connections: [],
    accounts: [],
    importBatches: [],
    transactions: [],
    categories: DEFAULT_CATEGORIES,
    rules: [],
    budgets: [],
    subscriptionOverrides: [],
    sampleData: false,
    settings,
  }
}

const SAMPLE_BUDGETS: Omit<Budget, 'id' | 'createdAt'>[] = [
  { categoryId: 'eating_out', period: 'monthly', limitMinor: 17500 },
  { categoryId: 'groceries', period: 'monthly', limitMinor: 40000 },
  { categoryId: 'shopping', period: 'monthly', limitMinor: 20000 },
  { categoryId: 'transport', period: 'monthly', limitMinor: 32000 },
  { categoryId: 'takeaways', period: 'weekly', limitMinor: 4500 },
]

/**
 * Live-mode bank actions, registered by data/liveSession.ts (keeps the store free
 * of network code and avoids an import cycle).
 */
export const liveBank: {
  sync: ((connectionId: string) => Promise<SyncOutcome>) | null
  /** Load what the server saved. Called once after syncing, however many banks there were. */
  refresh: (() => Promise<void>) | null
  reconnect: ((connectionId: string) => Promise<SyncOutcome>) | null
  disconnect: ((connectionId: string) => Promise<void>) | null
} = { sync: null, refresh: null, reconnect: null, disconnect: null }

export const useFinance = create<FinanceStore>()(
  persist(
    (set, get) => ({
      ...emptyData(),
      syncing: {},
      liveStatus: 'off',
      liveError: null,
      offlineSince: null,
      catchingUp: false,
      userEmail: null,
      saving: 0,
      bankServer: null,

      loadSampleData: () => {
        const s = get()
        if (s.mode !== 'local') throw new Error('Sample data is only available when using this computer (not cloud mode).')
        if (!s.sampleData && (s.accounts.length || s.transactions.length)) {
          throw new Error('You already have your own data, so sample data was not loaded (it never mixes with real data).')
        }
        const demo = generateDemoData()
        const imported = importProviderTransactions([], demo.transactions, { rules: [], reviewThreshold: s.settings.reviewThreshold })
        const createdAt = nowIso()
        set({
          ...emptyData(s.settings),
          sampleData: true,
          // Shown as hand-tracked accounts: there are no (pretend) live bank connections.
          accounts: demo.accounts.map((a) => ({ ...a, connectionId: null, lastSyncedAt: null, balanceUpdatedAt: createdAt })),
          transactions: imported.transactions,
          budgets: SAMPLE_BUDGETS.map((b) => ({ ...b, id: newId(), createdAt })),
        })
      },
      clearSampleData: () => {
        if (!get().sampleData) return
        set({ ...emptyData(get().settings), mode: get().mode })
      },
      resetToEmpty: (mode) => set({ ...emptyData(get().settings), mode, syncing: {}, liveStatus: mode === 'live' ? 'signed_out' : 'off', userEmail: null, offlineSince: null, catchingUp: false }),
      // In live mode this local change is mirrored to the database by liveSession
      // (which calls the server-side delete function for efficiency).
      deleteAllData: () =>
        set((s) => ({
          ...emptyData(s.settings),
          mode: s.mode,
          // Built-in categories stay; custom ones are removed.
          categories: s.categories.filter((c) => c.isDefault),
          initialised: true,
          syncing: {},
        })),

      updateTransaction: (id, patch) =>
        set((s) => ({
          transactions: s.transactions.map((t) => (t.id === id ? { ...t, ...patch, updatedAt: nowIso() } : t)),
        })),

      setTransactionCategory: (id, categoryId, { remember, applyToPast }) => {
        const s = get()
        const target = s.transactions.find((t) => t.id === id)
        if (!target) return 0
        const key = merchantKey(target.merchantName)
        const category = s.categories.find((c) => c.id === categoryId)
        let rules = s.rules
        if (remember && key) {
          rules = [
            ...rules.filter((r) => r.merchantKey !== key),
            { id: newId(), merchantKey: key, merchantLabel: target.merchantName, categoryId, createdAt: nowIso() },
          ]
        }
        const kindFor = (t: Transaction): TransactionKind => {
          if (category?.group === 'transfer') return 'transfer'
          if (category?.group === 'income') return 'income'
          if (t.kind === 'transfer' || t.kind === 'income') return t.amountMinor < 0 ? 'expense' : 'refund'
          return t.kind
        }
        let affected = 0
        const transactions = s.transactions.map((t) => {
          const isTarget = t.id === id
          const sameMerchant = applyToPast && remember && key && merchantKey(t.merchantName) === key && t.categorySource !== 'user'
          if (!isTarget && !sameMerchant) return t
          affected++
          return {
            ...t,
            categoryId,
            kind: kindFor(t),
            categorySource: isTarget ? ('user' as const) : ('merchant_rule' as const),
            confidence: 1,
            needsReview: false,
            updatedAt: nowIso(),
          }
        })
        set({ rules, transactions })
        return affected
      },

      addManualTransaction: (input) => {
        const account = get().accounts.find((a) => a.id === input.accountId)
        const currency = account?.currency ?? 'GBP'
        const tx: Transaction = {
          id: newId(),
          accountId: input.accountId,
          providerTxId: null,
          status: 'booked',
          bookedAt: input.bookedAt,
          amountMinor: input.amountMinor,
          currency,
          baseAmountMinor: toBaseMinor(input.amountMinor, currency),
          merchantName: input.merchantName,
          description: input.description,
          categoryId: input.categoryId,
          categorySource: 'user',
          confidence: 1,
          needsReview: false,
          kind: input.kind,
          excluded: false,
          personal: true,
          notes: input.notes,
          isManual: true,
          transferPairId: null,
          importBatchId: null,
          createdAt: nowIso(),
          updatedAt: nowIso(),
        }
        set((s) => ({ transactions: [...s.transactions, tx] }))
      },

      deleteTransaction: (id) =>
        set((s) => ({ transactions: s.transactions.filter((t) => !(t.id === id && t.isManual)) })),

      addCategory: (c) =>
        set((s) => ({ categories: [...s.categories, { ...c, id: uid('cat'), isDefault: false }] })),
      updateCategory: (id, patch) =>
        set((s) => ({ categories: s.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)) })),
      deleteCategory: (id) =>
        set((s) => {
          const cat = s.categories.find((c) => c.id === id)
          if (!cat || cat.isDefault) return s
          return {
            categories: s.categories.filter((c) => c.id !== id),
            transactions: s.transactions.map((t) =>
              t.categoryId === id ? { ...t, categoryId: FALLBACK_CATEGORY_ID, needsReview: true, updatedAt: nowIso() } : t,
            ),
            rules: s.rules.filter((r) => r.categoryId !== id),
            budgets: s.budgets.filter((b) => b.categoryId !== id),
          }
        }),
      deleteRule: (id) => set((s) => ({ rules: s.rules.filter((r) => r.id !== id) })),

      upsertBudget: (b) =>
        set((s) => {
          if (b.id && s.budgets.some((x) => x.id === b.id)) {
            return { budgets: s.budgets.map((x) => (x.id === b.id ? { ...x, ...b, id: x.id } : x)) }
          }
          return { budgets: [...s.budgets, { ...b, id: newId(), createdAt: nowIso() }] }
        }),
      deleteBudget: (id) => set((s) => ({ budgets: s.budgets.filter((b) => b.id !== id) })),

      setSubscriptionOverride: (o) =>
        set((s) => ({
          subscriptionOverrides: [...s.subscriptionOverrides.filter((x) => x.merchantKey !== o.merchantKey), o],
        })),
      clearSubscriptionOverride: (key) =>
        set((s) => ({ subscriptionOverrides: s.subscriptionOverrides.filter((x) => x.merchantKey !== key) })),

      updateAccount: (id, patch) =>
        set((s) => ({
          accounts: s.accounts.map((a) => {
            if (a.id !== id) return a
            const next: Account = { ...a, ...patch, ...('balanceMinor' in patch ? { balanceUpdatedAt: nowIso() } : {}) }
            // A corrected balance on a tracked account becomes the new starting point.
            if (next.tracking && ('balanceMinor' in patch || 'tracking' in patch)) {
              next.tracking = { ...next.tracking, anchorMinor: next.balanceMinor, anchorAt: nowIso() }
            }
            return next
          }),
        })),

      addAccount: (input) => {
        const account: Account = {
          id: newId(),
          connectionId: null,
          bank: input.bank,
          name: input.name.trim().slice(0, 80),
          type: input.type,
          currency: input.currency,
          balanceMinor: input.balanceMinor,
          balanceUpdatedAt: nowIso(),
          mask: input.mask,
          includeInTotals: true,
          lastSyncedAt: null,
          tracking: input.tracking ? { ...input.tracking, anchorMinor: input.balanceMinor, anchorAt: nowIso() } : null,
        }
        set((s) => ({ accounts: [...s.accounts, account] }))
        return account
      },

      deleteAccount: (id) =>
        set((s) => {
          const removed = new Set(s.transactions.filter((t) => t.accountId === id).map((t) => t.id))
          return {
            // Accounts that followed the deleted one keep their current balance and become plain manual accounts.
            accounts: s.accounts.filter((a) => a.id !== id).map((a) => (a.tracking?.sourceAccountId === id ? { ...a, tracking: null } : a)),
            importBatches: s.importBatches.filter((b) => b.accountId !== id),
            transactions: s.transactions
              .filter((t) => !removed.has(t.id))
              .map((t) => (t.transferPairId && removed.has(t.transferPairId) ? { ...t, transferPairId: null } : t)),
          }
        }),

      importStatement: (input) => {
        const s = get()
        const account = s.accounts.find((a) => a.id === input.accountId)
        if (!account) throw new Error('Choose an account to import into')
        const batchId = newId()
        const result = importProviderTransactions(s.transactions, input.rows, {
          rules: s.rules,
          reviewThreshold: s.settings.reviewThreshold,
          importBatchId: batchId,
          dropStalePending: false,
        })
        const duplicates = input.rows.length - result.inserted
        // Only take the statement's closing balance if the statement is at least as
        // recent as everything already recorded for this account — an older statement
        // must never overwrite a newer balance.
        const latestExisting = s.transactions.reduce(
          (max, t) => (t.accountId === account.id && t.bookedAt > max ? t.bookedAt : max),
          '',
        )
        const balanceUpdated = !!input.latestBalance && input.latestBalance.at >= latestExisting
        const batch: ImportBatch | null =
          result.inserted > 0
            ? {
                id: batchId,
                accountId: account.id,
                source: input.source,
                fileName: input.fileName,
                rowCount: input.rowCount,
                inserted: result.inserted,
                duplicates,
                createdAt: nowIso(),
              }
            : null
        set((st) => ({
          // Batch first so the database foreign key is satisfied when transactions are saved.
          importBatches: batch ? [batch, ...st.importBatches] : st.importBatches,
          transactions: result.transactions,
          accounts: balanceUpdated
            ? st.accounts.map((a) =>
                a.id === account.id ? { ...a, balanceMinor: input.latestBalance!.minor, balanceUpdatedAt: input.latestBalance!.at } : a,
              )
            : st.accounts,
        }))
        return { inserted: result.inserted, duplicates, batchId: batch?.id ?? null, balanceUpdated }
      },

      undoImport: (batchId) => {
        const removed = new Set(get().transactions.filter((t) => t.importBatchId === batchId).map((t) => t.id))
        set((s) => ({
          importBatches: s.importBatches.filter((b) => b.id !== batchId),
          transactions: s.transactions
            .filter((t) => !removed.has(t.id))
            .map((t) => (t.transferPairId && removed.has(t.transferPairId) ? { ...t, transferPairId: null } : t)),
        }))
        return removed.size
      },

      syncConnection: async (connectionId, { refresh = true } = {}) => {
        const conn = get().connections.find((c) => c.id === connectionId)
        if (!conn) return { ok: false, inserted: 0, updated: 0, unchanged: 0, message: 'Connection not found' }
        if (conn.status === 'expired' || conn.status === 'disconnected') {
          return { ok: false, inserted: 0, updated: 0, unchanged: 0, message: 'Consent has expired — reconnect this bank first.' }
        }
        set((s) => ({ syncing: { ...s.syncing, [connectionId]: true } }))
        try {
          if (get().mode === 'live') {
            // Real banks: the server fetches from the provider; we never fake a sync.
            if (!liveBank.sync) throw new Error('Cloud mode is still starting — try again in a moment.')
            const outcome = await liveBank.sync(connectionId)
            if (refresh) await liveBank.refresh?.()
            return outcome
          }
          // Bank connections only exist in cloud mode (the server holds the bank access).
          throw new Error('Bank syncing needs cloud mode — set it up in Settings → Account & cloud.')
        } catch (e) {
          const message = e instanceof Error ? e.message : 'Sync failed'
          return { ok: false, inserted: 0, updated: 0, unchanged: 0, message }
        } finally {
          set((st) => ({ syncing: { ...st.syncing, [connectionId]: false } }))
        }
      },

      syncAll: async () => {
        const ids = get().connections.filter((c) => c.status !== 'disconnected' && c.status !== 'expired').map((c) => c.id)
        // One at a time in live mode: the server pairs transfers against what the previous bank saved.
        if (get().mode === 'live') {
          const out: SyncOutcome[] = []
          for (const id of ids) out.push(await get().syncConnection(id, { refresh: false }))
          if (ids.length) await liveBank.refresh?.()
          return out
        }
        return Promise.all(ids.map((id) => get().syncConnection(id)))
      },

      reauthoriseConnection: async (connectionId) => {
        if (get().mode === 'live') {
          if (!liveBank.reconnect) return { ok: false, inserted: 0, updated: 0, unchanged: 0, message: 'Cloud mode is still starting.' }
          return liveBank.reconnect(connectionId)
        }
        return { ok: false, inserted: 0, updated: 0, unchanged: 0, message: 'Reconnecting a bank needs cloud mode — set it up in Settings → Account & cloud.' }
      },

      disconnectConnection: async (connectionId, deleteData) => {
        if (get().mode === 'live') {
          if (!liveBank.disconnect) throw new Error('Cloud mode is still starting.')
          // Revoke at the provider and delete tokens on the server first.
          await liveBank.disconnect(connectionId)
        }
        set((s) => {
          const accountIds = new Set(s.accounts.filter((a) => a.connectionId === connectionId).map((a) => a.id))
          if (deleteData) {
            const removed = new Set(s.transactions.filter((t) => accountIds.has(t.accountId)).map((t) => t.id))
            return {
              connections: s.connections.filter((c) => c.id !== connectionId),
              accounts: s.accounts.filter((a) => !accountIds.has(a.id)),
              importBatches: s.importBatches.filter((b) => !accountIds.has(b.accountId)),
              // The other leg of a transfer to a deleted account stays a transfer, but loses its pair.
              transactions: detectInternalTransfers(
                s.transactions
                  .filter((t) => !removed.has(t.id))
                  .map((t) => (t.transferPairId && removed.has(t.transferPairId) ? { ...t, transferPairId: null } : t)),
              ),
            }
          }
          return {
            connections: s.connections.map((c) =>
              c.id === connectionId ? { ...c, status: 'disconnected' as const, consentExpiresAt: null } : c,
            ),
          }
        })
      },

      updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
    }),
    {
      // Storage key kept from earlier versions so settings carry over.
      name: 'ledgerlight.demo.v1',
      version: 5,
      storage: createJSONStorage(() => localStorage),
      // v1–v2 held demo (sample) data → v3 starts blank. Settings and cloud mode are kept.
      migrate: (persisted, version) => {
        const old = (persisted ?? {}) as Partial<FinanceStore> & { mode?: string }
        if (version < 3) {
          return { ...emptyData(old.settings ?? DEFAULT_SETTINGS), mode: old.mode === 'live' ? 'live' : 'local' } as unknown as FinanceStore
        }
        // v3 → v4: refresh built-in category colours for the new theme (only ones you haven't changed).
        if (version < 4 && Array.isArray(old.categories)) {
          const fresh = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.color]))
          old.categories = old.categories.map((c) =>
            c.isDefault && PREVIOUS_DEFAULT_COLORS[c.id] === c.color ? { ...c, color: fresh.get(c.id) ?? c.color } : c,
          )
        }
        // v4 → v5: cherry theme — move the lime built-in colours over (only ones you haven't changed).
        if (version < 5 && Array.isArray(old.categories)) {
          const fresh = new Map(DEFAULT_CATEGORIES.map((c) => [c.id, c.color]))
          old.categories = old.categories.map((c) =>
            c.isDefault && LIME_DEFAULT_COLORS[c.id] === c.color ? { ...c, color: fresh.get(c.id) ?? c.color } : c,
          )
        }
        return old as unknown as FinanceStore
      },
      partialize: (s) => {
        // Live mode: real financial data stays in the database, not in local storage. (The
        // read-only offline copy lives separately in IndexedDB; see src/lib/offlineCache.ts.)
        // Local mode: your data is kept in this app's storage on this computer.
        if (s.mode === 'live') return { mode: s.mode, initialised: s.initialised, settings: s.settings } as unknown as FinanceStore
        const { syncing: _a, liveStatus: _b, liveError: _c, userEmail: _d, saving: _e, bankServer: _f, offlineSince: _g, catchingUp: _h, ...rest } = s
        void [_a, _b, _c, _d, _e, _f, _g, _h]
        return Object.fromEntries(Object.entries(rest).filter(([, v]) => typeof v !== 'function')) as unknown as FinanceStore
      },
    },
  ),
)

// Keep hand-tracked accounts (e.g. Revolut Savings) in step with the transfers on
// their connected account. Deferred so a cloud reload finishes first and the
// recomputed balance is then saved like any other change.
let trackingScheduled = false
let applyingTracking = false
/** True while the store is being updated with recalculated balances (not something you did). */
export const isApplyingTracking = () => applyingTracking
function scheduleTracking() {
  if (trackingScheduled) return
  trackingScheduled = true
  queueMicrotask(() => {
    trackingScheduled = false
    const s = useFinance.getState()
    const accounts = applyBalanceTracking(s.accounts, s.transactions)
    if (accounts === s.accounts) return
    applyingTracking = true
    try {
      useFinance.setState({ accounts })
    } finally {
      applyingTracking = false
    }
  })
}
useFinance.subscribe((next, prev) => {
  if (next.accounts !== prev.accounts || next.transactions !== prev.transactions) scheduleTracking()
})
// Saved data on this computer is restored before the listener above exists.
scheduleTracking()

/** Re-run categorisation for one transaction (used by "Suggest" in the editor). */
export function suggestCategory(tx: Transaction, rules: MerchantRule[]) {
  return categorise({ merchantName: tx.merchantName, description: tx.description, amountMinor: tx.amountMinor }, rules)
}
