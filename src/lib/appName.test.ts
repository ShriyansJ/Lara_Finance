import { readFileSync, readdirSync } from 'node:fs'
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

  it('is never written by hand in text people see, so a new name shows everywhere', () => {
    const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && !/appName\.ts$/.test(f))
    const found = files.flatMap((f) =>
      readFileSync(`src/${f}`, 'utf8')
        .split(/\r?\n/)
        .map((line, i) => ({ line: line.replace(/(^|\s)\/\/.*$/, ''), at: `${f}:${i + 1}` }))
        .filter(({ line }) => /\bLara\b/.test(line) && !/^\s*(\*|\{?\/\*)/.test(line))
        .map(({ at }) => at),
    )
    expect(files.length).toBeGreaterThan(50)
    expect(found).toEqual([])
  })

  it('shrinks the wordmark for longer names', () => {
    expect(wordmarkSize('Lara')).toContain('44px')
    expect(wordmarkSize('Money Manager')).toContain('36px')
    expect(wordmarkSize('My Little Money Tracker')).toContain('28px')
  })
})
