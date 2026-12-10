import { describe, expect, it, vi } from 'vitest'
import { derived, hourKey } from './derived'

describe('derived', () => {
  it('works something out once per list, and again when the list changes', () => {
    const add = vi.fn((l: number[]) => l.reduce((a, b) => a + b, 0))
    const list = [1, 2, 3]
    expect(derived([list], 'sum', () => add(list))).toBe(6)
    expect(derived([list], 'sum', () => add(list))).toBe(6)
    expect(add).toHaveBeenCalledTimes(1)
    const changed = [...list, 4]
    expect(derived([changed], 'sum', () => add(changed))).toBe(10)
    expect(add).toHaveBeenCalledTimes(2)
  })

  it('keeps different questions and different combinations of data apart', () => {
    const a = [1]
    const b = [2]
    expect(derived([a], 'x', () => 'a:x')).toBe('a:x')
    expect(derived([a], 'y', () => 'a:y')).toBe('a:y')
    expect(derived([a, b], 'x', () => 'ab:x')).toBe('ab:x')
    expect(derived([b, a], 'x', () => 'ba:x')).toBe('ba:x')
    expect(derived([a], 'x', () => 'wrong')).toBe('a:x')
  })

  it('remembers results that are undefined or null', () => {
    const fn = vi.fn(() => null)
    const src = {}
    derived([src], 'k', fn)
    derived([src], 'k', fn)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('moves to a new key each hour', () => {
    const t = Date.parse('2026-12-10T10:59:59Z')
    expect(hourKey(t)).toBe(hourKey(t - 60_000))
    expect(hourKey(t)).not.toBe(hourKey(t + 1000))
  })
})
