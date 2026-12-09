/**
 * Where the app finds your Supabase project.
 *
 * Either set VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY at build time, or enter
 * them in Settings → Account & cloud (stored on this device only). Both values
 * are *public by design* — Row Level Security is what protects your data — but
 * we actively refuse the secret service-role key so it can never end up in
 * the app by mistake.
 */

export interface BackendConfig {
  url: string
  anonKey: string
  source: 'env' | 'settings'
}

const STORAGE_KEY = 'ledgerlight.backend'

function decodeJwtRole(key: string): string | null {
  const parts = key.split('.')
  if (parts.length !== 3) return null
  try {
    const json = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
    return typeof json.role === 'string' ? json.role : null
  } catch {
    return null
  }
}

/** Returns an error message, or null when the values look valid. */
export function validateBackendConfig(url: string, anonKey: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    return 'Enter the full project URL, e.g. https://abcdefgh.supabase.co'
  }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
  if (!local && parsed.protocol !== 'https:') return 'The project URL must start with https://'
  if (!local && !parsed.hostname.endsWith('.supabase.co')) return 'The project URL should end in .supabase.co'
  const key = anonKey.trim()
  if (!key) return 'Paste the anon (publishable) key'
  if (key.startsWith('sb_secret_')) return 'That is the SECRET key. Never put it in the app — use the publishable / anon key instead.'
  const role = decodeJwtRole(key)
  if (role === 'service_role') return 'That is the service_role key, which bypasses all security. Use the anon key instead.'
  if (!key.startsWith('sb_publishable_') && role !== 'anon') return "That doesn't look like a Supabase anon / publishable key"
  return null
}

export function getBackendConfig(): BackendConfig | null {
  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const envKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (envUrl && envKey && !validateBackendConfig(envUrl, envKey)) return { url: envUrl.trim(), anonKey: envKey.trim(), source: 'env' }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as { url?: string; anonKey?: string }
    if (v.url && v.anonKey && !validateBackendConfig(v.url, v.anonKey)) return { url: v.url, anonKey: v.anonKey, source: 'settings' }
  } catch {
    /* ignore corrupt config */
  }
  return null
}

/**
 * When a cloud project is configured (built into the app via .env, or added in
 * Settings), Lara requires an account: there is no "this computer only" mode.
 */
export function accountRequired(): boolean {
  return !!getBackendConfig()
}

export function saveBackendConfig(url: string, anonKey: string) {
  const error = validateBackendConfig(url, anonKey)
  if (error) throw new Error(error)
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ url: new URL(url.trim()).origin, anonKey: anonKey.trim() }))
}

export function clearBackendConfig() {
  localStorage.removeItem(STORAGE_KEY)
}
