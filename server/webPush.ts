/**
 * Web Push sender (RFC 8291 message encryption + RFC 8292 VAPID), using only
 * WebCrypto so it runs unchanged in Supabase Edge Functions and Node.
 *
 * The message is encrypted for one device: Apple / Google / Mozilla pass it on
 * but cannot read it.
 */

export interface PushTarget {
  endpoint: string
  /** The device's public key and shared secret (base64url), from PushSubscription.toJSON(). */
  p256dh: string
  auth: string
}

export interface VapidKeys {
  /** Uncompressed P-256 public key, base64url (the app subscribes with the same one). */
  publicKey: string
  /** Private scalar, base64url. Server secret. */
  privateKey: string
  /** Contact URL for the push service. */
  subject: string
}

export interface PushMessage {
  title: string
  body: string
  /** Replaces an earlier notification with the same tag. */
  tag: string
}

/** 'gone' = the device unsubscribed or was reset: forget it. */
export type PushResult = 'sent' | 'gone' | 'failed'

const ALLOWED_HOSTS = ['push.apple.com', 'fcm.googleapis.com', 'push.services.mozilla.com', 'notify.windows.com']

/** Only ever contact real push services, whatever address a client hands us. */
export function isPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' && !u.port && !u.username && endpoint.length <= 1000 && ALLOWED_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`))
  } catch {
    return false
  }
}

const enc = new TextEncoder()

export function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

export function toBase64Url(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Private JWK for a raw P-256 key pair. */
function privateJwk(publicRaw: Uint8Array, d: string): JsonWebKey {
  return { kty: 'EC', crv: 'P-256', x: toBase64Url(publicRaw.slice(1, 33)), y: toBase64Url(publicRaw.slice(33, 65)), d, ext: true }
}

async function hkdf(salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, bytes: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8))
}

/** RFC 8291 (aes128gcm). `fixed` exists only so tests can check the RFC's worked example. */
export async function encryptForDevice(
  plaintext: Uint8Array,
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  fixed?: { salt: string; publicKey: string; privateKey: string },
): Promise<Uint8Array<ArrayBuffer>> {
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' }
  const devicePublic = fromBase64Url(target.p256dh)
  const deviceKey = await crypto.subtle.importKey('raw', devicePublic, ecdh, false, [])

  let ownPublic: Uint8Array<ArrayBuffer>
  let ownPrivate: CryptoKey
  if (fixed) {
    ownPublic = fromBase64Url(fixed.publicKey)
    ownPrivate = await crypto.subtle.importKey('jwk', privateJwk(ownPublic, fixed.privateKey), ecdh, false, ['deriveBits'])
  } else {
    const pair = (await crypto.subtle.generateKey(ecdh, true, ['deriveBits'])) as CryptoKeyPair
    ownPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
    ownPrivate = pair.privateKey
  }
  const salt = fixed ? fromBase64Url(fixed.salt) : crypto.getRandomValues(new Uint8Array(16))

  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: deviceKey }, ownPrivate, 256))
  const ikm = await hkdf(fromBase64Url(target.auth), shared, concat(enc.encode('WebPush: info\0'), devicePublic, ownPublic), 32)
  const cek = await hkdf(salt, ikm, concat(enc.encode('Content-Encoding: aes128gcm\0')), 16)
  const nonce = await hkdf(salt, ikm, concat(enc.encode('Content-Encoding: nonce\0')), 12)

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  // 0x02 marks the last (only) record.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(plaintext, new Uint8Array([2]))))
  const recordSize = new Uint8Array([0, 0, 16, 0]) // 4096
  return concat(salt, recordSize, new Uint8Array([ownPublic.length]), ownPublic, sealed)
}

/** Proves to the push service that the message comes from Lara's server (RFC 8292). */
export async function vapidHeader(endpoint: string, keys: VapidKeys, now = new Date()): Promise<string> {
  const part = (v: unknown) => toBase64Url(enc.encode(JSON.stringify(v)))
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now.getTime() / 1000) + 12 * 3600,
    sub: keys.subject,
  })}`
  const alg = { name: 'ECDSA', namedCurve: 'P-256' }
  const key = await crypto.subtle.importKey('jwk', privateJwk(fromBase64Url(keys.publicKey), keys.privateKey), alg, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned)))
  return `vapid t=${unsigned}.${toBase64Url(sig)}, k=${keys.publicKey}`
}

export async function sendPush(target: PushTarget, message: PushMessage, keys: VapidKeys, fetchFn: typeof fetch = fetch): Promise<PushResult> {
  if (!isPushEndpoint(target.endpoint)) return 'gone'
  try {
    const res = await fetchFn(target.endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: {
        Authorization: await vapidHeader(target.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        // Phone off at midnight? Keep trying until midday, then drop it.
        TTL: String(12 * 3600),
        Urgency: 'high',
        Topic: message.tag,
      },
      body: await encryptForDevice(enc.encode(JSON.stringify(message)), target),
    })
    if (res.ok) return 'sent'
    return res.status === 404 || res.status === 410 ? 'gone' : 'failed'
  } catch {
    return 'failed'
  }
}
