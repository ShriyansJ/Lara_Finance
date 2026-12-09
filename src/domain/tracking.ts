/**
 * Balance tracking for accounts the bank won't share through Open Banking
 * (Revolut Savings, Monzo pots, …).
 *
 * The money still moves through an account that IS connected: "To Savings" /
 * "From Savings" show up there. So a tracked account remembers
 *   - which connected account to watch (sourceAccountId),
 *   - which transfer labels belong to it (labels, lower-cased merchant names),
 *   - a known balance at a point in time (anchorMinor at anchorAt),
 * and its balance is: anchor − Σ(source transfers with those labels after anchorAt).
 * Money leaving the source (negative) arrives here, and vice versa.
 *
 * Interest paid inside the savings account is invisible to us, so the user
 * corrects the balance occasionally; each correction becomes the new anchor.
 */
import type { Account, BalanceTracking, Transaction } from './types'

/** Labels that look like moves between an account and its savings / pots. */
const SAVINGS_LABEL = /\b(savings?|vaults?|pots?|saving challenge|save the change|round ?ups?|spare change)\b/i

export const trackingLabel = (merchantName: string) => merchantName.trim().toLowerCase().slice(0, 120)

/** Transfers on the source account that move money in/out of the tracked account, after the anchor. */
export function trackedTransfers(tracking: BalanceTracking, transactions: Transaction[]): Transaction[] {
  const labels = new Set(tracking.labels)
  const after = new Date(tracking.anchorAt).getTime()
  return transactions.filter(
    (t) => t.accountId === tracking.sourceAccountId && labels.has(trackingLabel(t.merchantName)) && new Date(t.bookedAt).getTime() > after,
  )
}

export function trackedBalance(tracking: BalanceTracking, transactions: Transaction[]): { balanceMinor: number; lastMovementAt: string | null } {
  const moves = trackedTransfers(tracking, transactions)
  let balanceMinor = tracking.anchorMinor
  let last: string | null = null
  for (const t of moves) {
    balanceMinor -= t.amountMinor
    if (!last || t.bookedAt > last) last = t.bookedAt
  }
  return { balanceMinor, lastMovementAt: last }
}

/**
 * Recompute every tracked account. Returns the SAME array when nothing
 * changed (the cloud save diff relies on object identity).
 */
export function applyBalanceTracking(accounts: Account[], transactions: Transaction[]): Account[] {
  if (!accounts.some((a) => a.tracking)) return accounts
  let changed = false
  const next = accounts.map((a) => {
    if (!a.tracking) return a
    const { balanceMinor, lastMovementAt } = trackedBalance(a.tracking, transactions)
    const updatedAt = lastMovementAt && lastMovementAt > a.tracking.anchorAt ? lastMovementAt : a.tracking.anchorAt
    if (balanceMinor === a.balanceMinor && updatedAt === a.balanceUpdatedAt) return a
    changed = true
    return { ...a, balanceMinor, balanceUpdatedAt: updatedAt }
  })
  return changed ? next : accounts
}

export interface TrackingSuggestion {
  account: Account
  /** Savings-looking transfer labels on this account, most used first. */
  labels: { label: string; display: string; count: number }[]
  total: number
}

/**
 * Connected accounts (same bank + currency) that show transfers to/from
 * savings — candidates to drive a hand-tracked savings account.
 */
export function suggestTrackingSources(
  target: { bank: Account['bank']; currency: string; id?: string },
  accounts: Account[],
  transactions: Transaction[],
): TrackingSuggestion[] {
  const sources = accounts.filter((a) => a.connectionId && a.id !== target.id && a.bank === target.bank && a.currency === target.currency)
  const out: TrackingSuggestion[] = []
  for (const account of sources) {
    const counts = new Map<string, { display: string; count: number }>()
    for (const t of transactions) {
      if (t.accountId !== account.id || t.kind !== 'transfer' || !SAVINGS_LABEL.test(t.merchantName)) continue
      const label = trackingLabel(t.merchantName)
      const c = counts.get(label) ?? { display: t.merchantName.trim(), count: 0 }
      c.count++
      counts.set(label, c)
    }
    const labels = [...counts.entries()].map(([label, c]) => ({ label, ...c })).sort((a, b) => b.count - a.count)
    if (labels.length) out.push({ account, labels, total: labels.reduce((n, l) => n + l.count, 0) })
  }
  return out.sort((a, b) => b.total - a.total)
}

/** Validate tracking data read from storage/the cloud; anything malformed is dropped. */
export function parseTracking(v: unknown): BalanceTracking | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.sourceAccountId !== 'string' || typeof o.anchorAt !== 'string' || Number.isNaN(Date.parse(o.anchorAt))) return null
  if (typeof o.anchorMinor !== 'number' || !Number.isSafeInteger(o.anchorMinor)) return null
  if (!Array.isArray(o.labels) || !o.labels.every((l) => typeof l === 'string') || o.labels.length === 0 || o.labels.length > 20) return null
  return { sourceAccountId: o.sourceAccountId, labels: (o.labels as string[]).map(trackingLabel), anchorMinor: o.anchorMinor, anchorAt: o.anchorAt }
}
