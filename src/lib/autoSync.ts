import type { BankConnection } from '@/domain/types'

/** Banks refresh by themselves when Lara is opened and the last refresh was longer ago than this. */
export const AUTO_SYNC_AFTER_MS = 60 * 60 * 1000

/** Connections worth refreshing automatically: still usable, and not refreshed in the last hour. */
export function connectionsDueForAutoSync(connections: BankConnection[], now: number): BankConnection[] {
  return connections.filter(
    (c) =>
      c.bank !== 'manual' &&
      c.status !== 'disconnected' &&
      c.status !== 'expired' &&
      (!c.lastSyncedAt || Number.isNaN(Date.parse(c.lastSyncedAt)) || now - Date.parse(c.lastSyncedAt) > AUTO_SYNC_AFTER_MS),
  )
}
