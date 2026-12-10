import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { getBackendConfig } from './backendConfig'
import { getAppName } from '@/lib/appName'

let client: SupabaseClient | null = null
let clientKey = ''

/** Lazily-created Supabase client for the configured project (null if not configured). */
export function getSupabase(): SupabaseClient | null {
  const config = getBackendConfig()
  if (!config) return null
  const key = `${config.url}|${config.anonKey}`
  if (!client || clientKey !== key) {
    client = createClient(config.url, config.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Desktop app: no OAuth redirects land back in this window.
        detectSessionInUrl: false,
        storageKey: 'ledgerlight.auth',
      },
    })
    clientKey = key
  }
  return client
}

export function requireSupabase(): SupabaseClient {
  const c = getSupabase()
  if (!c) throw new Error('Cloud storage is not configured yet. Add your Supabase project in Settings → Account & cloud.')
  return c
}

/** Turn Supabase/PostgREST errors into short, safe messages (never raw payloads). */
export function friendlyError(error: unknown): string {
  const e = error as { message?: string; code?: string; status?: number } | null
  const msg = e?.message ?? String(error)
  if (/Invalid login credentials/i.test(msg)) return 'Email or password is incorrect.'
  if (/Email not confirmed/i.test(msg)) return 'Please confirm your email address first (check your inbox), then sign in.'
  if (/User already registered/i.test(msg)) return 'An account with this email already exists — sign in instead.'
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return `Can't reach ${getAppName()}'s server. Check your internet connection and try again.`
  if (/relation .* does not exist|Could not find the table/i.test(msg)) return 'The database tables are missing — run the setup SQL in your Supabase project (see docs/SUPABASE.md).'
  if (/JWT|token/i.test(msg) && e?.status === 401) return 'Your session has expired. Please sign in again.'
  if (/row-level security/i.test(msg)) return 'Permission denied by the database security rules.'
  return msg.length > 200 ? `${msg.slice(0, 200)}…` : msg
}
