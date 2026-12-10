/**
 * Builds the server from environment variables. Used by the Edge Functions
 * (Deno) and by local scripts (Node). Secrets are read here and nowhere else.
 */
import { createClient } from '@supabase/supabase-js'
import { importTokenKey } from './crypto'
import { TrueLayerProvider } from './providers/truelayer'
import { ProviderError, type BankProvider, type ProviderName } from './providers/types'
import { SupabaseServerRepository } from './supabaseServerRepository'
import { SupabasePushRepository } from './supabasePushRepository'
import { sendPush, type VapidKeys } from './webPush'
import type { HandlerConfig } from './handlers'

export type Env = (name: string) => string | undefined

/** The bank provider is TrueLayer. TRUELAYER_ENV=live connects real banks; anything else uses the sandbox. */
export function makeProvider(env: Env): TrueLayerProvider {
  return new TrueLayerProvider({
    clientId: env('TRUELAYER_CLIENT_ID') ?? '',
    clientSecret: env('TRUELAYER_CLIENT_SECRET') ?? '',
    environment: env('TRUELAYER_ENV') === 'live' ? 'live' : 'sandbox',
  })
}

export async function buildHandlerConfig(env: Env): Promise<HandlerConfig> {
  const url = env('SUPABASE_URL')
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !serviceKey) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing')
  const provider: ProviderName = 'truelayer'
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const tokenKey = await importTokenKey(env('TOKEN_ENCRYPTION_KEY'))
  const instance: BankProvider = makeProvider(env)
  const vapid: VapidKeys = {
    publicKey: env('VAPID_PUBLIC_KEY') ?? '',
    privateKey: env('VAPID_PRIVATE_KEY') ?? '',
    subject: env('VAPID_SUBJECT') ?? url,
  }
  return {
    provider,
    environment: instance.environment,
    callbackUrl: env('BANK_CALLBACK_URL') ?? `${url}/functions/v1/bank-callback`,
    cronSecret: env('CRON_SECRET') ?? null,
    sync: {
      repo: new SupabaseServerRepository(db),
      tokenKey,
      providerFor: (name) => {
        if (name !== provider) throw new ProviderError('not_configured', `${name} is not configured on this server`)
        return instance
      },
    },
    ...(vapid.publicKey && vapid.privateKey
      ? { push: { repo: new SupabasePushRepository(db), send: (device, message) => sendPush(device, message, vapid) } }
      : {}),
    getUserId: async (authorization) => {
      const token = authorization?.replace(/^Bearer\s+/i, '')
      if (!token) return null
      const { data, error } = await db.auth.getUser(token)
      return error || !data.user ? null : data.user.id
    },
    accounts: {
      verifyPassword: async (authorization, password) => {
        const token = authorization.replace(/^Bearer\s+/i, '')
        const { data } = await db.auth.getUser(token)
        const email = data.user?.email
        if (!email) return false
        // A throwaway client signs in with the password; the user is about to be deleted, so the extra session is short-lived.
        const anon = createClient(url, env('SUPABASE_ANON_KEY') ?? serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
        const res = await anon.auth.signInWithPassword({ email, password })
        return !res.error && res.data.user?.id === data.user!.id
      },
      deleteUser: async (userId) => {
        const { error } = await db.auth.admin.deleteUser(userId)
        if (error) throw new Error('delete failed')
      },
    },
  }
}
