/**
 * Encryption at rest for bank tokens (AES-256-GCM, Web Crypto).
 *
 * Format: "v1.<base64 iv>.<base64 ciphertext+tag>". The 32-byte key comes from
 * the TOKEN_ENCRYPTION_KEY server secret and never reaches the app or the
 * database. The connection id is bound as additional authenticated data, so a
 * token copied onto a different connection row fails to decrypt.
 */

const b64 = {
  encode(bytes: Uint8Array) {
    let s = ''
    for (const b of bytes) s += String.fromCharCode(b)
    return btoa(s)
  },
  decode(text: string) {
    const s = atob(text)
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  },
}

export async function importTokenKey(base64Key: string | undefined): Promise<CryptoKey> {
  if (!base64Key) throw new Error('TOKEN_ENCRYPTION_KEY is not set')
  const raw = b64.decode(base64Key.trim())
  if (raw.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded')
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function encryptToken(key: CryptoKey, plaintext: string, connectionId: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(connectionId) },
    key,
    new TextEncoder().encode(plaintext),
  )
  return `v1.${b64.encode(iv)}.${b64.encode(new Uint8Array(ct))}`
}

export async function decryptToken(key: CryptoKey, payload: string, connectionId: string): Promise<string> {
  const [version, ivText, ctText] = payload.split('.')
  if (version !== 'v1' || !ivText || !ctText) throw new Error('Unrecognised token format')
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64.decode(ivText), additionalData: new TextEncoder().encode(connectionId) },
    key,
    b64.decode(ctText),
  )
  return new TextDecoder().decode(pt)
}

/** Generate a new random key (used by `npm run keygen`). */
export function generateKeyBase64() {
  return b64.encode(crypto.getRandomValues(new Uint8Array(32)))
}

/** URL-safe random string for OAuth `state`. */
export function randomState(bytes = 24) {
  return b64.encode(crypto.getRandomValues(new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
