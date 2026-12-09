import { beforeEach, describe, expect, it } from 'vitest'
import { consumeFreshSignIn, disableLock, getLockConfig, markFreshSignIn, setLockAfter, unlockMethodName, userWasVerified } from './appLock'

// Minimal localStorage for the node test environment.
const mem = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, v),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as Storage

const seed = (owner: string, lockAfter = 60) =>
  localStorage.setItem('lara.app-lock.v1', JSON.stringify({ [owner]: { credentialId: 'abc', lockAfter, createdAt: '2026-12-09T00:00:00Z' } }))

describe('app lock (Face ID)', () => {
  beforeEach(() => mem.clear())

  it('only trusts a device response that says the person was verified (Face ID / passcode), not just present', () => {
    const data = new Uint8Array(37)
    data[32] = 0x01 // user present only
    expect(userWasVerified(data.buffer)).toBe(false)
    data[32] = 0x05 // present + verified
    expect(userWasVerified(data.buffer)).toBe(true)
    expect(userWasVerified(new Uint8Array(10).buffer)).toBe(false)
  })

  it('keeps the lock per account on this device, and can change or remove it', () => {
    seed('me@example.com')
    expect(getLockConfig('ME@example.com')?.lockAfter).toBe(60)
    expect(getLockConfig('someone-else@example.com')).toBeNull()
    setLockAfter('me@example.com', 0)
    expect(getLockConfig('me@example.com')?.lockAfter).toBe(0)
    disableLock('me@example.com')
    expect(getLockConfig('me@example.com')).toBeNull()
  })

  it('ignores corrupt stored settings instead of locking you out', () => {
    localStorage.setItem('lara.app-lock.v1', '{not json')
    expect(getLockConfig('me@example.com')).toBeNull()
    localStorage.setItem('lara.app-lock.v1', JSON.stringify({ 'me@example.com': { credentialId: '' } }))
    expect(getLockConfig('me@example.com')).toBeNull()
  })

  it("doesn't ask for Face ID straight after a password sign-in (once)", () => {
    expect(consumeFreshSignIn()).toBe(false)
    markFreshSignIn()
    expect(consumeFreshSignIn()).toBe(true)
    expect(consumeFreshSignIn()).toBe(false)
  })

  it('names the unlock method the way each device does', () => {
    expect(unlockMethodName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('Face ID')
    expect(unlockMethodName('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('fingerprint or face unlock')
    expect(unlockMethodName('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows Hello')
  })
})
