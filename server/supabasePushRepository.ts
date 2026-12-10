/** Devices that receive the daily spending message (service role only). */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PushDevice, PushRepository } from './dailySpend'

const MAX_DEVICES_PER_USER = 10

function check<T>(res: { data: T | null; error: { message?: string } | null }): T {
  if (res.error) throw new Error(`Database error: ${res.error.message ?? 'unknown'}`)
  return res.data as T
}

interface DeviceRow {
  id: string
  user_id: string
  endpoint: string
  p256dh: string
  auth: string
  time_zone: string
  last_day: string | null
}

export class SupabasePushRepository implements PushRepository {
  constructor(private readonly db: SupabaseClient) {}

  private get table() {
    return this.db.from('push_subscriptions')
  }

  async saveDevice(d: Omit<PushDevice, 'id' | 'lastDay'>) {
    check(
      await this.table.upsert(
        { user_id: d.userId, endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, time_zone: d.timeZone, updated_at: new Date().toISOString() },
        { onConflict: 'endpoint' },
      ),
    )
    // Old phones and re-installs leave dead entries behind: keep only the most recently used.
    const rows = check(await this.table.select('id').eq('user_id', d.userId).order('updated_at', { ascending: false })) as { id: string }[]
    const extra = rows.slice(MAX_DEVICES_PER_USER).map((r) => r.id)
    if (extra.length) check(await this.table.delete().in('id', extra))
  }

  async removeDevice(userId: string, endpoint: string) {
    check(await this.table.delete().eq('user_id', userId).eq('endpoint', endpoint))
  }

  async removeDeviceById(id: string) {
    check(await this.table.delete().eq('id', id))
  }

  async listDevices(): Promise<PushDevice[]> {
    const out: PushDevice[] = []
    for (let from = 0; ; from += 1000) {
      const rows = check(await this.table.select('id, user_id, endpoint, p256dh, auth, time_zone, last_day').order('id').range(from, from + 999)) as DeviceRow[]
      out.push(...rows.map((r) => ({ id: r.id, userId: r.user_id, endpoint: r.endpoint, p256dh: r.p256dh, auth: r.auth, timeZone: r.time_zone, lastDay: r.last_day })))
      if (rows.length < 1000) return out
    }
  }

  async claimDay(id: string, day: string) {
    const rows = check(await this.table.update({ last_day: day }).eq('id', id).or(`last_day.is.null,last_day.lt.${day}`).select('id')) as { id: string }[]
    return rows.length > 0
  }

  async restoreDay(id: string, previous: string | null) {
    check(await this.table.update({ last_day: previous }).eq('id', id))
  }
}
