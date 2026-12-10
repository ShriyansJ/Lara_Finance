/**
 * App lock with Face ID / Touch ID / fingerprint / Windows Hello.
 *
 * Uses WebAuthn with the device's built-in authenticator: turning the lock on
 * creates a passkey for Lara on this device; unlocking asks the device to
 * verify you with it (Face ID on iPhone). Lara never sees your face, fingerprint
 * or device passcode — only a yes/no from the device.
 *
 * This is a quick lock in front of an already signed-in session (like a banking
 * app's Face ID screen). Your account password stays the real key: it can
 * always unlock, and signing out removes access entirely.
 *
 * Stored per device (localStorage), per account: just the passkey's id and the
 * chosen auto-lock delay. Nothing biometric is stored anywhere.
 */
import { getAppName } from './appName'

const KEY = 'lara.app-lock.v1'

export type LockAfter = 0 | 60 | 300 | 900
export const LOCK_AFTER_OPTIONS: { value: LockAfter; label: string }[] = [
  { value: 0, label: 'Immediately' },
  { value: 60, label: 'After 1 minute' },
  { value: 300, label: 'After 5 minutes' },
  { value: 900, label: 'After 15 minutes' },
]

export interface AppLockConfig {
  /** WebAuthn credential id (base64url). */
  credentialId: string
  /** Seconds in the background before Lara locks again. */
  lockAfter: LockAfter
  createdAt: string
}

type Store = Record<string, AppLockConfig>

function readAll(): Store {
  try {
    const raw = localStorage.getItem(KEY)
    const v = raw ? (JSON.parse(raw) as unknown) : null
    return v && typeof v === 'object' ? (v as Store) : {}
  } catch {
    return {}
  }
}

function writeAll(s: Store) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* storage unavailable: the lock simply can't be turned on */
  }
}

/** Which account the lock belongs to ("this-device" when not signed in). */
const ownerKey = (owner: string | null) => (owner ?? 'this-device').toLowerCase()

export function getLockConfig(owner: string | null): AppLockConfig | null {
  const c = readAll()[ownerKey(owner)]
  return c && typeof c.credentialId === 'string' && c.credentialId ? c : null
}

export function setLockAfter(owner: string | null, lockAfter: LockAfter) {
  const all = readAll()
  const c = all[ownerKey(owner)]
  if (!c) return
  all[ownerKey(owner)] = { ...c, lockAfter }
  writeAll(all)
}

export function disableLock(owner: string | null) {
  const all = readAll()
  delete all[ownerKey(owner)]
  writeAll(all)
}

/** Set just before a password sign-in, so the person isn't asked for Face ID straight after typing their password. */
let freshSignIn = false
export function markFreshSignIn() {
  freshSignIn = true
}
export function consumeFreshSignIn(): boolean {
  const v = freshSignIn
  freshSignIn = false
  return v
}

// ---------------------------------------------------------------------------
// Device support
// ---------------------------------------------------------------------------

const inDesktopApp = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/** Is Face ID / fingerprint / Windows Hello available here? (Not offered inside the desktop app.) */
export async function lockSupported(): Promise<boolean> {
  return (await lockSupport()).status === 'available'
}

export type LockSupport =
  /** The device says Face ID / fingerprint is ready for web apps. */
  | { status: 'available' }
  /** The device didn't confirm it, but setting up may still work (some iPhone home-screen apps answer "no" wrongly). */
  | { status: 'uncertain'; reason: string }
  /** It can't work here at all. */
  | { status: 'unavailable'; reason: string }

/** Can this device lock Lara with Face ID / fingerprint, and if not, why not? */
export async function lockSupport(): Promise<LockSupport> {
  if (typeof window === 'undefined' || inDesktopApp()) return { status: 'unavailable', reason: 'Not available in the desktop app.' }
  if (!window.isSecureContext) return { status: 'unavailable', reason: `${getAppName()} has to be opened from its secure (https) address.` }
  if (!window.PublicKeyCredential || !navigator.credentials) return { status: 'unavailable', reason: 'This browser does not support passkeys (Face ID for websites).' }
  try {
    if (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) return { status: 'available' }
    return { status: 'uncertain', reason: "Your phone didn't confirm that Face ID is available to web apps. Check that Face ID is set up (Settings → Face ID & Passcode) and that iCloud Keychain / Passwords is on, then try." }
  } catch {
    return { status: 'uncertain', reason: "Your phone didn't say whether Face ID is available to web apps." }
  }
}

/** What the device calls its unlock method, for labels. */
export function unlockMethodName(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  if (/iPhone|iPad|iPod/i.test(ua)) return 'Face ID'
  if (/Android/i.test(ua)) return 'fingerprint or face unlock'
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Touch ID'
  if (/Windows/i.test(ua)) return 'Windows Hello'
  return 'device unlock'
}

// ---------------------------------------------------------------------------
// WebAuthn
// ---------------------------------------------------------------------------

const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n))

function toBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

/** Bit 2 of the authenticator-data flags byte: the device verified the user (Face ID / PIN), not just "someone tapped". */
export function userWasVerified(authenticatorData: ArrayBuffer): boolean {
  const data = new Uint8Array(authenticatorData)
  return data.length > 32 && (data[32] & 0x04) !== 0
}

export class LockError extends Error {
  /** true when the person cancelled or the system needs a tap first (not a real failure). */
  readonly cancelled: boolean
  constructor(message: string, cancelled = false) {
    super(message)
    this.cancelled = cancelled
  }
}

function explain(e: unknown): LockError {
  if (e instanceof LockError) return e
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError' || name === 'AbortError') return new LockError('Cancelled', true)
  if (name === 'InvalidStateError') return new LockError(`Face ID is already set up for ${getAppName()} on this device.`)
  if (name === 'SecurityError') return new LockError(`Face ID only works on the secure (https) version of ${getAppName()}.`)
  return new LockError(e instanceof Error ? e.message : 'Face ID is not available right now.')
}

/** Turn the lock on: asks for Face ID once and remembers the passkey for this device + account. */
export async function enableLock(owner: string | null, lockAfter: LockAfter = 60): Promise<AppLockConfig> {
  // Only refuse when it truly can't work; an "uncertain" device gets to try (the phone shows its own Face ID prompt or an error).
  const support = await lockSupport()
  if (support.status === 'unavailable') throw new LockError(support.reason)
  try {
    const cred = (await navigator.credentials.create({
      publicKey: {
        rp: { name: getAppName(), id: window.location.hostname },
        user: { id: randomBytes(16), name: owner ?? getAppName(), displayName: owner ? `${getAppName()} · ${owner}` : getAppName() },
        challenge: randomBytes(32),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 }, // ES256
          { type: 'public-key', alg: -257 }, // RS256
        ],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' },
        attestation: 'none',
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null
    if (!cred) throw new LockError('Cancelled', true)
    const config: AppLockConfig = { credentialId: toBase64Url(cred.rawId), lockAfter, createdAt: new Date().toISOString() }
    const all = readAll()
    all[ownerKey(owner)] = config
    writeAll(all)
    return config
  } catch (e) {
    throw explain(e)
  }
}

/** Ask the device to verify the person (Face ID). Resolves on success, throws LockError otherwise. */
export async function verifyWithDevice(config: AppLockConfig): Promise<void> {
  try {
    const cred = (await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32),
        rpId: window.location.hostname,
        allowCredentials: [{ type: 'public-key', id: fromBase64Url(config.credentialId), transports: ['internal', 'hybrid'] }],
        userVerification: 'required',
        timeout: 60_000,
      },
    })) as PublicKeyCredential | null
    if (!cred) throw new LockError('Cancelled', true)
    if (toBase64Url(cred.rawId) !== config.credentialId) throw new LockError('A different passkey was used. Use your password instead.')
    const response = cred.response as AuthenticatorAssertionResponse
    if (!userWasVerified(response.authenticatorData)) throw new LockError('Your device did not confirm it was you. Try again.')
  } catch (e) {
    throw explain(e)
  }
}
