import { differenceInCalendarDays } from 'date-fns'
import type { CurrencyCode, MerchantRule, Transaction, TransactionStatus } from './types'
import { categorise, merchantKey } from './categorize'
import { detectInternalTransfers } from './finance'
import { toBaseMinor } from '@/lib/fx'

/**
 * Import pipeline shared by statement import (CSV) and bank sync
 * (Phase 3). Responsible for:
 *   - de-duplication on (accountId, providerTxId)
 *   - promoting pending transactions to booked without creating a duplicate
 *   - automatic categorisation with a confidence score
 *   - internal-transfer detection
 *   - never overwriting a category or note the user has set
 */

/** Shape of a transaction as delivered by a bank provider adapter. */
export interface ProviderTransaction {
  accountId: string
  providerTxId: string
  status: TransactionStatus
  bookedAt: string
  amountMinor: number
  currency: CurrencyCode
  merchantName: string
  description: string
  /** Category suggested by the source (e.g. Monzo's own category); used only if our rules find nothing. */
  categoryHint?: string
}

export interface ImportOptions {
  rules: MerchantRule[]
  reviewThreshold: number
  now?: Date
  idFactory?: () => string
  /** Tag new transactions with the CSV import they came from. */
  importBatchId?: string | null
  /**
   * Remove pending transactions the provider stopped reporting. True for bank
   * syncs (which return the full recent window); false for CSV files, which may
   * only cover part of a date range.
   */
  dropStalePending?: boolean
}

export interface ImportResult {
  transactions: Transaction[]
  inserted: number
  updated: number
  unchanged: number
  /** Pending transactions removed because the bank no longer reports them. */
  droppedPending: number
}

const defaultId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `tx_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`

export function buildTransaction(p: ProviderTransaction, opts: ImportOptions, id: string): Transaction {
  let c = categorise(p, opts.rules)
  if (c.source === 'fallback' && p.categoryHint) {
    c = { ...c, categoryId: p.categoryHint, source: 'pattern', confidence: 0.65 }
  }
  const nowIso = (opts.now ?? new Date()).toISOString()
  return {
    id,
    accountId: p.accountId,
    providerTxId: p.providerTxId,
    status: p.status,
    bookedAt: p.bookedAt,
    amountMinor: p.amountMinor,
    currency: p.currency,
    baseAmountMinor: toBaseMinor(p.amountMinor, p.currency),
    merchantName: p.merchantName,
    description: p.description,
    categoryId: c.categoryId,
    categorySource: c.source,
    confidence: c.confidence,
    needsReview: c.confidence < opts.reviewThreshold,
    kind: c.kind,
    excluded: false,
    personal: true,
    notes: '',
    isManual: false,
    transferPairId: null,
    importBatchId: opts.importBatchId ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
}

/**
 * Find the pending transaction a newly-booked one replaces. Some providers
 * (e.g. TrueLayer for several banks) issue a *new* id when a card payment
 * settles, and the settled amount can differ slightly (tips, FX).
 */
function findPendingMatch(
  existing: Transaction[],
  p: ProviderTransaction,
  incomingKeys: Set<string>,
  claimed: Set<string>,
): Transaction | undefined {
  if (p.status !== 'booked') return undefined
  const key = merchantKey(p.merchantName)
  return existing.find(
    (t) =>
      t.status === 'pending' &&
      !claimed.has(t.id) &&
      // Only pending items the provider has stopped reporting under their old id.
      !incomingKeys.has(`${t.accountId}|${t.providerTxId}`) &&
      new Date(t.bookedAt) <= new Date(p.bookedAt) &&
      t.accountId === p.accountId &&
      Math.sign(t.amountMinor) === Math.sign(p.amountMinor) &&
      Math.abs(t.amountMinor - p.amountMinor) <= Math.max(100, Math.abs(p.amountMinor) * 0.2) &&
      merchantKey(t.merchantName) === key &&
      Math.abs(differenceInCalendarDays(new Date(p.bookedAt), new Date(t.bookedAt))) <= 7,
  )
}

/**
 * When a bank connection starts syncing an account you previously filled from
 * statement files, the same purchase arrives with a different id. Adopt the
 * imported copy (same account, same amount, within 2 days) instead of adding a
 * duplicate. Only booked bank transactions adopt, and each copy only once.
 */
function findImportedMatch(existing: Transaction[], p: ProviderTransaction, claimed: Set<string>): Transaction | undefined {
  if (p.status !== 'booked' || p.providerTxId.startsWith('csv:') || /^(monzo|revolut|santander|generic)_/.test(p.providerTxId)) return undefined
  return existing.find(
    (t) =>
      t.importBatchId !== null &&
      !claimed.has(t.id) &&
      t.accountId === p.accountId &&
      t.amountMinor === p.amountMinor &&
      Math.abs(differenceInCalendarDays(new Date(p.bookedAt), new Date(t.bookedAt))) <= 2,
  )
}

export function importProviderTransactions(
  existing: Transaction[],
  incoming: ProviderTransaction[],
  opts: ImportOptions,
): ImportResult {
  const newId = opts.idFactory ?? defaultId
  const nowIso = (opts.now ?? new Date()).toISOString()
  const byKey = new Map(existing.map((t) => [`${t.accountId}|${t.providerTxId}`, t]))
  const result = [...existing]
  const indexOf = new Map(result.map((t, i) => [t.id, i]))
  let inserted = 0
  let updated = 0
  let unchanged = 0

  const incomingKeys = new Set(incoming.map((p) => `${p.accountId}|${p.providerTxId}`))
  const claimed = new Set<string>()

  for (const p of incoming) {
    // Exact id match first; otherwise a pending transaction that existed BEFORE this import.
    const current =
      byKey.get(`${p.accountId}|${p.providerTxId}`) ??
      findPendingMatch(existing, p, incomingKeys, claimed) ??
      findImportedMatch(existing, p, claimed)
    if (current) claimed.add(current.id)
    if (!current) {
      const tx = buildTransaction(p, opts, newId())
      indexOf.set(tx.id, result.length)
      result.push(tx)
      byKey.set(`${tx.accountId}|${tx.providerTxId}`, tx)
      inserted++
      continue
    }

    const changed =
      current.status !== p.status ||
      current.amountMinor !== p.amountMinor ||
      current.bookedAt !== p.bookedAt ||
      current.providerTxId !== p.providerTxId ||
      current.description !== p.description
    if (!changed) {
      unchanged++
      continue
    }
    // Update bank-owned fields only; keep user-owned fields (category if user-set, notes, flags).
    const next: Transaction = {
      ...current,
      providerTxId: p.providerTxId,
      status: p.status,
      bookedAt: p.bookedAt,
      amountMinor: p.amountMinor,
      currency: p.currency,
      baseAmountMinor: toBaseMinor(p.amountMinor, p.currency),
      description: p.description,
      merchantName: current.categorySource === 'user' ? current.merchantName : p.merchantName,
      // Adopted by a bank feed: it no longer belongs to the statement import (undoing that import must keep it).
      importBatchId: current.providerTxId !== p.providerTxId && !opts.importBatchId ? null : current.importBatchId,
      updatedAt: nowIso,
    }
    result[indexOf.get(current.id)!] = next
    byKey.delete(`${current.accountId}|${current.providerTxId}`)
    byKey.set(`${next.accountId}|${next.providerTxId}`, next)
    updated++
  }

  // Drop pending transactions the provider has stopped reporting (authorisation
  // released) — only for accounts included in this import and older than 10 days.
  const importedAccounts = new Set(incoming.map((p) => p.accountId))
  const seen = incomingKeys
  const now = opts.now ?? new Date()
  const before = result.length
  const kept = result.filter(
    (t) =>
      opts.dropStalePending === false ||
      !(
        t.status === 'pending' &&
        !t.isManual &&
        importedAccounts.has(t.accountId) &&
        !seen.has(`${t.accountId}|${t.providerTxId}`) &&
        differenceInCalendarDays(now, new Date(t.bookedAt)) > 10
      ),
  )

  return {
    transactions: detectInternalTransfers(kept),
    inserted,
    updated,
    unchanged,
    droppedPending: before - kept.length,
  }
}
