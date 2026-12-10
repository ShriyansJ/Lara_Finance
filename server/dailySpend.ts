/**
 * The midnight "you spent £X yesterday" message.
 *
 * A scheduled job runs every 30 minutes and handles the devices where it has
 * just turned midnight, wherever they are: refresh that person's banks, add up
 * the day that ended with the SAME rules as the app (transfers and excluded
 * transactions ignored, refunds taken off), and send one short message. Days
 * with nothing spent are silent.
 */
import type { Transaction } from '../src/domain/types'
import { totals } from '../src/domain/finance'
import { formatMoney } from '../src/lib/money'
import { syncConnection, type SyncDeps } from './sync'
import type { PushMessage, PushResult, PushTarget } from './webPush'

export interface PushDevice extends PushTarget {
  id: string
  userId: string
  timeZone: string
  /** Last day (YYYY-MM-DD) already handled for this device. */
  lastDay: string | null
}

export interface PushRepository {
  /** Adds the device, or updates it (and its owner) if the address is already known. */
  saveDevice(d: Omit<PushDevice, 'id' | 'lastDay'>): Promise<void>
  removeDevice(userId: string, endpoint: string): Promise<void>
  removeDeviceById(id: string): Promise<void>
  listDevices(): Promise<PushDevice[]>
  /** Marks `day` as handled; false if it already was (so it is never sent twice). */
  claimDay(id: string, day: string): Promise<boolean>
  /** Undo a claim after a temporary failure, so the next run tries again. */
  restoreDay(id: string, previous: string | null): Promise<void>
}

export interface DailySpendDeps {
  sync: SyncDeps
  push: PushRepository
  send: (device: PushTarget, message: PushMessage) => Promise<PushResult>
}

const SYNC_TIMEOUT_MS = 60_000
/** Skip banks refreshed moments ago (banks allow only ~4 unattended refreshes a day). */
const FRESH_MS = 10 * 60_000

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

function localParts(at: Date, timeZone: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  )
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) }
}

/** The day that has just ended if it is between 00:00 and 00:59 there, otherwise null. */
export function dayJustEnded(now: Date, timeZone: string): string | null {
  const { day, hour } = localParts(now, timeZone)
  if (hour !== 0) return null
  return new Date(Date.parse(`${day}T00:00:00Z`) - 864e5).toISOString().slice(0, 10)
}

/** The message for one day, or null when nothing was spent. */
export function dailySpendMessage(transactions: Transaction[], day: string, timeZone: string): PushMessage | null {
  const ofDay = transactions.filter((t) => localParts(new Date(t.bookedAt), timeZone).day === day)
  const { spending } = totals(ofDay)
  if (spending <= 0) return null
  const payments = ofDay.filter((t) => t.kind === 'expense' && !t.excluded).length
  const date = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T00:00:00Z`))
  return {
    title: `You spent ${formatMoney(spending)} yesterday`,
    body: `${date} · ${payments} payment${payments === 1 ? '' : 's'}`,
    tag: 'daily-spend',
  }
}

/** Best effort: if a bank is slow or down, the message uses what Lara already has. */
async function refreshBanks(d: SyncDeps, userId: string, now: Date) {
  const due = (await d.repo.listConnectionsForUser(userId)).filter(
    (c) =>
      (c.status === 'connected' || c.status === 'expiring_soon' || c.status === 'error') &&
      (!c.lastSyncedAt || now.getTime() - new Date(c.lastSyncedAt).getTime() > FRESH_MS),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const work = (async () => {
    // One at a time: each sync pairs transfers against what the previous one saved.
    for (const c of due) await syncConnection(d, c.id, 'scheduled')
  })().catch(() => undefined)
  await Promise.race([work, new Promise<void>((r) => (timer = setTimeout(r, SYNC_TIMEOUT_MS)))])
  clearTimeout(timer)
}

export interface DailySpendReport {
  due: number
  sent: number
  nothingSpent: number
  failed: number
}

export async function sendDailySpend(d: DailySpendDeps): Promise<DailySpendReport> {
  const now = d.sync.now?.() ?? new Date()
  const report: DailySpendReport = { due: 0, sent: 0, nothingSpent: 0, failed: 0 }
  const byUser = new Map<string, { device: PushDevice; day: string }[]>()
  for (const device of await d.push.listDevices()) {
    const day = isTimeZone(device.timeZone) ? dayJustEnded(now, device.timeZone) : null
    if (!day || (device.lastDay && device.lastDay >= day)) continue
    byUser.set(device.userId, [...(byUser.get(device.userId) ?? []), { device, day }])
    report.due++
  }

  await Promise.all(
    [...byUser].map(async ([userId, devices]) => {
      try {
        await refreshBanks(d.sync, userId, now).catch(() => undefined)
        // Two local days back covers "yesterday" in every time zone.
        const transactions = await d.sync.repo.loadTransactions(userId, new Date(now.getTime() - 50 * 3600_000).toISOString())
        for (const { device, day } of devices) {
          if (!(await d.push.claimDay(device.id, day))) continue
          const message = dailySpendMessage(transactions, day, device.timeZone)
          if (!message) {
            report.nothingSpent++
            continue
          }
          const result = await d.send(device, message)
          if (result === 'sent') report.sent++
          else {
            report.failed++
            if (result === 'gone') await d.push.removeDeviceById(device.id)
            else await d.push.restoreDay(device.id, device.lastDay)
          }
        }
      } catch {
        // One person's problem must not stop everyone else's message.
        report.failed++
      }
    }),
  )
  return report
}

/** POST /daily-spend — called only by the database's scheduled job. */
export function createDailySpendHandler(cfg: { cronSecret: string | null; daily: DailySpendDeps | null }) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    if (!cfg.cronSecret || req.headers.get('x-cron-secret') !== cfg.cronSecret) return json({ error: 'unauthorised' }, 401)
    if (!cfg.daily) return json({ error: 'not_configured' }, 503)
    return json(await sendDailySpend(cfg.daily))
  }
}
