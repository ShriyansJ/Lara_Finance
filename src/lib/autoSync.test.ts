import { describe, expect, it } from 'vitest'
import type { BankConnection } from '@/domain/types'
import { AUTO_SYNC_AFTER_MS, connectionsDueForAutoSync } from './autoSync'
import { isNetworkError } from './offlineCache'

const now = Date.parse('2026-12-09T12:00:00Z')
const conn = (id: string, patch: Partial<BankConnection>): BankConnection => ({
  id,
  bank: 'monzo',
  provider: 'truelayer',
  status: 'connected',
  consentExpiresAt: null,
  lastSyncedAt: new Date(now - 10 * 60 * 1000).toISOString(),
  lastSyncError: null,
  createdAt: '2026-12-01T00:00:00Z',
  ...patch,
})

describe('automatic bank refresh', () => {
  it('only refreshes banks not updated in the last hour', () => {
    const due = connectionsDueForAutoSync(
      [
        conn('fresh', {}),
        conn('old', { lastSyncedAt: new Date(now - AUTO_SYNC_AFTER_MS - 1).toISOString() }),
        conn('never', { lastSyncedAt: null }),
        conn('just-under', { lastSyncedAt: new Date(now - AUTO_SYNC_AFTER_MS + 1000).toISOString() }),
      ],
      now,
    ).map((c) => c.id)
    expect(due).toEqual(['old', 'never'])
  })

  it('skips banks that are disconnected or whose consent has expired', () => {
    const due = connectionsDueForAutoSync(
      [conn('gone', { status: 'disconnected', lastSyncedAt: null }), conn('expired', { status: 'expired', lastSyncedAt: null }), conn('err', { status: 'error', lastSyncedAt: null })],
      now,
    ).map((c) => c.id)
    expect(due).toEqual(['err'])
  })
})

describe('offline detection', () => {
  it('recognises "no signal" errors but not real server errors', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isNetworkError({ message: 'TypeError: Load failed' })).toBe(true) // Safari
    expect(isNetworkError({ name: 'AuthRetryableFetchError', message: '' })).toBe(true)
    expect(isNetworkError({ message: 'permission denied for table transactions', status: 403 })).toBe(false)
    expect(isNetworkError(null)).toBe(false)
  })
})
