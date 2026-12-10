/**
 * Client for the server-side bank functions (Supabase Edge Function "bank").
 * The app never talks to a bank or provider directly and never sees tokens.
 */
import { FunctionsHttpError } from '@supabase/supabase-js'
import type { BankId } from '@/domain/types'
import { friendlyError, requireSupabase } from './supabaseClient'

export interface BankServerStatus {
  provider: 'truelayer'
  environment: 'sandbox' | 'live'
  banks: BankId[]
}

export interface ServerSyncResult {
  status: 'success' | 'error'
  inserted: number
  updated: number
  error: string | null
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const db = requireSupabase()
  const { data, error } = await db.functions.invoke('bank', { body })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null)
      if ((payload?.error === 'not_configured' && !String(body.action).startsWith('push_')) || error.context.status === 404)
        throw new Error('Bank connections are not set up on your server yet — see docs/BANK-CONNECTIONS.md.')
      throw new Error(payload?.message ?? 'The bank service returned an error.')
    }
    throw new Error(friendlyError(error))
  }
  return data as T
}

export const bankApi = {
  status: () => call<BankServerStatus>({ action: 'status' }),
  connect: (bank: BankId, connectionId?: string) => call<{ url: string }>({ action: 'connect', bank, connectionId }),
  sync: (connectionId: string) => call<ServerSyncResult>({ action: 'sync', connectionId }),
  disconnect: (connectionId: string) => call<{ ok: true }>({ action: 'disconnect', connectionId }),
  pushSubscribe: (subscription: PushSubscriptionJSON, timeZone: string, welcome: boolean) =>
    call<{ ok: true }>({ action: 'push_subscribe', subscription, timeZone, welcome }),
  pushUnsubscribe: (endpoint: string) => call<{ ok: true }>({ action: 'push_unsubscribe', endpoint }),
}
