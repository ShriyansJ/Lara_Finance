import { describe, expect, it } from 'vitest'
import { DEFAULT_APP_NAME, MAX_APP_NAME, cleanAppName, wordmarkSize } from './appName'

describe('app name', () => {
  it('tidies what you type', () => {
    expect(cleanAppName('  My   Money ')).toBe('My Money')
    expect(cleanAppName('Bank\u202e\u0007ie')).toBe('Bankie')
  })

  it('falls back to Lara when empty', () => {
    expect(cleanAppName('')).toBe(DEFAULT_APP_NAME)
    expect(cleanAppName('   ')).toBe(DEFAULT_APP_NAME)
  })

  it('caps the length without splitting an emoji', () => {
    const long = cleanAppName('a'.repeat(MAX_APP_NAME - 1) + '💸💸')
    expect([...long].length).toBe(MAX_APP_NAME)
    expect(long.endsWith('💸')).toBe(true)
  })

  it('shrinks the wordmark for longer names', () => {
    expect(wordmarkSize('Lara')).toContain('44px')
    expect(wordmarkSize('Money Manager')).toContain('36px')
    expect(wordmarkSize('My Little Money Tracker')).toContain('28px')
  })
})
