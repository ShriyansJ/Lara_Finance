import { describe, expect, it } from 'vitest'
import { formatMoney } from './money'

describe('short money format', () => {
  const short = (minor: number) => formatMoney(minor, 'GBP', { compact: true })

  it('keeps both pence digits under £1,000', () => {
    expect(short(70920)).toBe('£709.20')
    expect(short(-70920)).toBe('-£709.20')
    expect(short(1005)).toBe('£10.05')
  })

  it('leaves the pence off whole pounds and zero', () => {
    expect(short(0)).toBe('£0')
    expect(short(50000)).toBe('£500')
  })

  it('still shortens thousands', () => {
    expect(short(123456)).toBe('£1.2K')
  })
})
