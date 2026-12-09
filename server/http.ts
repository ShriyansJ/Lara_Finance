import { ProviderError } from './providers/types'

/**
 * fetch() with a timeout and safe retries.
 *
 * Retries only on network errors, 429 and 5xx (idempotent GETs and token
 * refreshes). Never logs request/response bodies — they contain financial data
 * and tokens.
 */
export interface HttpOptions {
  method?: 'GET' | 'POST' | 'DELETE'
  headers?: Record<string, string>
  body?: string | URLSearchParams
  timeoutMs?: number
  retries?: number
  /** Injectable for tests. */
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
}

export interface HttpResult<T> {
  status: number
  data: T
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export async function httpJson<T>(url: string, opts: HttpOptions = {}): Promise<HttpResult<T>> {
  const f = opts.fetchImpl ?? fetch
  const sleep = opts.sleep ?? defaultSleep
  const retries = opts.retries ?? (opts.method === 'POST' ? 1 : 3)
  let attempt = 0
  for (;;) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 20_000)
    let res: Response
    try {
      res = await f(url, { method: opts.method ?? 'GET', headers: opts.headers, body: opts.body, signal: controller.signal })
    } catch {
      clearTimeout(timer)
      if (attempt < retries) {
        await sleep(backoff(attempt++))
        continue
      }
      throw new ProviderError('temporary', 'Network error talking to the bank provider')
    }
    clearTimeout(timer)

    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const retryAfter = Number(res.headers.get('retry-after'))
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 30) * 1000 : backoff(attempt))
      attempt++
      continue
    }

    const text = await res.text()
    let data: unknown = null
    try {
      data = text ? JSON.parse(text) : null
    } catch {
      data = null
    }
    if (!res.ok) throw classify(res.status, data)
    return { status: res.status, data: data as T }
  }
}

function backoff(attempt: number) {
  return Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250)
}

/** Map an HTTP failure to a ProviderError without leaking the response body. */
export function classify(status: number, body: unknown): ProviderError {
  const b = (body ?? {}) as Record<string, unknown>
  const code = String(b.error ?? b.code ?? b.error_code ?? (b as { error_description?: string }).error_description ?? '').toLowerCase()
  if (status === 429) return new ProviderError('rate_limited', 'Rate limited by provider', status)
  if (status >= 500 || /aspsp_error|provider_error|temporarily_unavailable|provider_timeout|connector_/.test(code))
    return new ProviderError('temporary', 'Provider unavailable', status)
  if (/invalid_grant|expired|consent_expired|access_expired|expired_session/.test(code)) return new ProviderError('consent_expired', 'Consent expired', status)
  if (/revoked|access_denied|closed_session|session_not_authorized/.test(code)) return new ProviderError('consent_revoked', 'Consent revoked', status)
  if (status === 401 || status === 403) return new ProviderError('consent_expired', 'Not authorised', status)
  return new ProviderError('invalid_request', `Provider rejected request (${status}${code ? `: ${code.slice(0, 60)}` : ''})`, status)
}

/** Decimal string ("12.34", "-0.5", 12.3) → integer minor units, no float maths. */
export function decimalToMinor(value: string | number, exponent = 2): number {
  const s = typeof value === 'number' ? value.toFixed(exponent) : value.trim()
  const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(s)
  if (!m) throw new ProviderError('invalid_request', `Unexpected amount format`)
  const frac = (m[3] ?? '').padEnd(exponent, '0').slice(0, exponent)
  const minor = Number(m[2]) * 10 ** exponent + Number(frac || '0')
  return m[1] === '-' ? -minor : minor
}

/** Keep only the last 4 digits of an account/card number. */
export function maskOf(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '')
  return digits.length >= 2 ? digits.slice(-4) : null
}
