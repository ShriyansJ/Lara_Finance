/**
 * HTTP handlers for the bank integration (runtime-agnostic Request → Response).
 *
 *   POST /bank            (signed-in user; JSON {action, …})
 *     status      → which provider is configured (+ sandbox/live)
 *     connect     → {url} consent link for {bank} (or renew {connectionId})
 *     sync        → sync one of YOUR connections now
 *     disconnect  → revoke + delete tokens
 *     delete_account → {password, confirm:'DELETE'}: re-checks the password, revokes
 *                      every bank connection, then deletes the login and all data
 *     push_subscribe   → this device wants the daily spending message {subscription, timeZone, welcome}
 *     push_unsubscribe → this device no longer wants it {endpoint}
 *   POST /background-sync  with header x-cron-secret → refresh every bank whose turn it is
 *   GET  /bank-callback?code&state  (public; the bank redirects here)
 *
 * Never returns tokens, never logs request bodies.
 */
import { completeConnection, connectBank, disconnectAllBanks, disconnectBank, syncConnection, syncDueConnections, type SyncDeps } from './sync'
import { ProviderError, type ProviderName, type PsuContext } from './providers/types'
import { isTimeZone, type PushRepository } from './dailySpend'
import { isPushEndpoint, type PushMessage, type PushResult, type PushTarget } from './webPush'
import { OPEN_BANKING_BANKS, isConnectableBank, type BankId } from '../src/domain/types'

export interface HandlerConfig {
  sync: SyncDeps
  provider: ProviderName
  environment: 'sandbox' | 'live'
  /** Public URL of the callback function (must be registered with the provider). */
  callbackUrl: string
  cronSecret: string | null
  /** Resolve the signed-in user from the Authorization header (null = not signed in). */
  getUserId: (authorization: string | null) => Promise<string | null>
  /** Account management (needs the service role). Absent = deleting accounts is not available. */
  accounts?: {
    /** True when `password` is the signed-in user's current password. */
    verifyPassword: (authorization: string, password: string) => Promise<boolean>
    /** Permanently deletes the login; every table cascades from auth.users. */
    deleteUser: (userId: string) => Promise<void>
  }
  /** Phone notifications. Absent = not set up on this server. */
  push?: {
    repo: PushRepository
    send: (device: PushTarget, message: PushMessage) => Promise<PushResult>
  }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

const BANKS: readonly BankId[] = OPEN_BANKING_BANKS

function errorResponse(e: unknown) {
  if (e instanceof ProviderError) {
    const status = e.kind === 'invalid_request' ? 400 : e.kind === 'not_configured' ? 503 : e.kind === 'rate_limited' ? 429 : 409
    return json({ error: e.kind, message: e.kind === 'invalid_request' ? e.message : e.userMessage }, status)
  }
  return json({ error: 'server_error', message: 'Something went wrong on the server. Please try again.' }, 500)
}

function psuFrom(req: Request): PsuContext | undefined {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('cf-connecting-ip') || ''
  const ua = req.headers.get('user-agent') || ''
  return ip && ua ? { ipAddress: ip, userAgent: ua.slice(0, 200) } : undefined
}

/** The browser's PushSubscription.toJSON(), checked before it is stored or contacted. */
function parseSubscription(v: unknown): PushTarget | null {
  const s = v as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  const { p256dh, auth } = s?.keys ?? {}
  if (typeof s?.endpoint !== 'string' || !isPushEndpoint(s.endpoint)) return null
  // A 65-byte public key and a 16-byte secret, base64url.
  if (typeof p256dh !== 'string' || !/^[\w-]{87}=?$/.test(p256dh) || typeof auth !== 'string' || !/^[\w-]{22}(==)?$/.test(auth)) return null
  return { endpoint: s.endpoint, p256dh, auth }
}

/** POST /background-sync — called only by the database's scheduled job, so it needs the shared secret instead of a login. */
export function createBackgroundSyncHandler(cfg: Pick<HandlerConfig, 'cronSecret' | 'sync'>) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)
    if (!cfg.cronSecret || req.headers.get('x-cron-secret') !== cfg.cronSecret) return json({ error: 'unauthorised' }, 401)
    return json({ ...(await syncDueConnections(cfg.sync)) })
  }
}

export function createBankHandler(cfg: HandlerConfig) {
  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

    const userId = await cfg.getUserId(req.headers.get('authorization'))
    if (!userId) return json({ error: 'unauthorised', message: 'Please sign in again.' }, 401)

    let body: { action?: string; bank?: string; connectionId?: string; password?: unknown; confirm?: unknown; subscription?: unknown; timeZone?: unknown; welcome?: unknown; endpoint?: unknown }
    try {
      body = await req.json()
    } catch {
      return json({ error: 'bad_request', message: 'Invalid request' }, 400)
    }
    const uuid = /^[0-9a-f-]{36}$/i
    try {
      switch (body.action) {
        case 'status':
          return json({ provider: cfg.provider, environment: cfg.environment, banks: BANKS })
        case 'connect': {
          if (typeof body.bank !== 'string' || !isConnectableBank(body.bank)) return json({ error: 'bad_request', message: 'That bank cannot be connected through Open Banking' }, 400)
          if (body.connectionId && !uuid.test(body.connectionId)) return json({ error: 'bad_request', message: 'Invalid connection' }, 400)
          const { url } = await connectBank(cfg.sync, {
            userId,
            bank: body.bank as BankId,
            provider: cfg.provider,
            redirectUri: cfg.callbackUrl,
            connectionId: body.connectionId ?? null,
          })
          return json({ url })
        }
        case 'sync': {
          if (!body.connectionId || !uuid.test(body.connectionId)) return json({ error: 'bad_request', message: 'Invalid connection' }, 400)
          const conn = await cfg.sync.repo.getConnection(body.connectionId)
          if (!conn || conn.userId !== userId) return json({ error: 'not_found', message: 'Connection not found' }, 404)
          return json(await syncConnection(cfg.sync, conn.id, 'manual', psuFrom(req)))
        }
        case 'disconnect': {
          if (!body.connectionId || !uuid.test(body.connectionId)) return json({ error: 'bad_request', message: 'Invalid connection' }, 400)
          await disconnectBank(cfg.sync, { userId, connectionId: body.connectionId })
          return json({ ok: true })
        }
        case 'delete_account': {
          if (!cfg.accounts) return json({ error: 'not_configured', message: 'Deleting accounts is not available on this server.' }, 503)
          if (body.confirm !== 'DELETE') return json({ error: 'bad_request', message: 'Please confirm by typing DELETE.' }, 400)
          if (typeof body.password !== 'string' || !body.password || body.password.length > 200)
            return json({ error: 'bad_request', message: 'Please enter your password.' }, 400)
          if (!(await cfg.accounts.verifyPassword(req.headers.get('authorization')!, body.password)))
            return json({ error: 'wrong_password', message: 'That password is not right.' }, 403)
          await disconnectAllBanks(cfg.sync, userId)
          await cfg.accounts.deleteUser(userId)
          return json({ ok: true })
        }
        case 'push_subscribe': {
          if (!cfg.push) return json({ error: 'not_configured', message: 'Notifications are not set up on the server yet.' }, 503)
          const target = parseSubscription(body.subscription)
          if (!target || typeof body.timeZone !== 'string' || body.timeZone.length > 64 || !isTimeZone(body.timeZone))
            return json({ error: 'bad_request', message: "This device's notification details weren't accepted." }, 400)
          await cfg.push.repo.saveDevice({ ...target, userId, timeZone: body.timeZone })
          if (body.welcome !== true) return json({ ok: true })
          const result = await cfg.push.send(target, {
            title: 'Daily spending is on',
            body: "Just after midnight, you'll get what you spent that day.",
            tag: 'daily-spend',
          })
          if (result === 'sent') return json({ ok: true })
          await cfg.push.repo.removeDevice(userId, target.endpoint)
          return json({ error: 'push_failed', message: "The test message couldn't be delivered to this device. Please try again." }, 502)
        }
        case 'push_unsubscribe': {
          if (!cfg.push) return json({ ok: true })
          if (typeof body.endpoint !== 'string') return json({ error: 'bad_request', message: 'Invalid device' }, 400)
          await cfg.push.repo.removeDevice(userId, body.endpoint)
          return json({ ok: true })
        }
        default:
          return json({ error: 'bad_request', message: 'Unknown action' }, 400)
      }
    } catch (e) {
      return errorResponse(e)
    }
  }
}

// ---------------------------------------------------------------------------
// Callback page (shown in the user's browser after they approve at the bank)
// ---------------------------------------------------------------------------

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function callbackPage(title: string, message: string, ok: boolean) {
  const html = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} · Lara</title>
<style>
:root{color-scheme:dark light}body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#0b0b0f;color:#ececf1}
@media (prefers-color-scheme:light){body{background:#f7f7fa;color:#1a1a22}.card{background:#fff!important;border-color:#e4e4ea!important}p{color:#555!important}}
.card{max-width:420px;margin:24px;padding:32px;border-radius:16px;background:#16161c;border:1px solid #26262e;text-align:center}
.icon{width:48px;height:48px;border-radius:14px;display:grid;place-items:center;margin:0 auto 16px;font-size:24px;background:${ok ? '#123d2c' : '#3d1a1a'};color:${ok ? '#4ade80' : '#f87171'}}
h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#a1a1aa;line-height:1.5}
</style></head><body><div class="card"><div class="icon">${ok ? '✓' : '!'}</div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></div></body></html>`
  return new Response(html, {
    status: ok ? 200 : 400,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
    },
  })
}

export function createCallbackHandler(cfg: Pick<HandlerConfig, 'sync' | 'callbackUrl'>) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 })
    const url = new URL(req.url)
    const error = url.searchParams.get('error')
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    if (error) {
      // Consume the state so the link can't be replayed.
      if (state) await cfg.sync.repo.consumeAuthState(state).catch(() => null)
      return callbackPage('Connection cancelled', 'The bank connection was not completed. You can close this window and try again from Lara.', false)
    }
    if (!code || !state) return callbackPage('Something went wrong', 'This page was opened without the details from your bank. Please start again from Lara.', false)
    try {
      const { sync } = await completeConnection(cfg.sync, { code, state, redirectUri: cfg.callbackUrl })
      return callbackPage(
        'Bank connected',
        sync.status === 'success'
          ? `Imported ${sync.inserted} transactions. You can close this window and return to Lara.`
          : `Connected, but the first sync didn't finish (${sync.error}). Lara will retry automatically.`,
        true,
      )
    } catch (e) {
      const msg = e instanceof ProviderError ? (e.kind === 'invalid_request' ? e.message : e.userMessage) : 'An unexpected error occurred.'
      return callbackPage("Couldn't connect your bank", `${msg} You can close this window and try again from Lara.`, false)
    }
  }
}
