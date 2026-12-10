import { describe, expect, it } from 'vitest'
import type { Transaction } from '../src/domain/types'
import { generateKeyBase64, importTokenKey } from './crypto'
import { createDailySpendHandler, dailySpendMessage, dayJustEnded, sendDailySpend, type DailySpendDeps, type PushDevice, type PushRepository } from './dailySpend'
import { createBankHandler } from './handlers'
import { MemoryRepository } from './memoryRepository'
import { encryptForDevice, fromBase64Url, isPushEndpoint, sendPush, toBase64Url, vapidHeader, type PushMessage, type PushResult } from './webPush'

let n = 0
const tx = (amountMinor: number, bookedAt: string, over: Partial<Transaction> = {}): Transaction => ({
  id: `t${n++}`,
  accountId: 'a1',
  providerTxId: null,
  status: 'booked',
  bookedAt,
  amountMinor,
  currency: 'GBP',
  baseAmountMinor: amountMinor,
  merchantName: 'Tesco',
  description: '',
  categoryId: 'groceries',
  categorySource: 'user',
  confidence: 1,
  needsReview: false,
  kind: amountMinor < 0 ? 'expense' : 'income',
  excluded: false,
  personal: true,
  notes: '',
  isManual: false,
  transferPairId: null,
  importBatchId: null,
  createdAt: '',
  updatedAt: '',
  ...over,
})

class MemoryPush implements PushRepository {
  devices: PushDevice[] = []
  async saveDevice(d: Omit<PushDevice, 'id' | 'lastDay'>) {
    this.devices = [...this.devices.filter((x) => x.endpoint !== d.endpoint), { ...d, id: `d${this.devices.length}`, lastDay: null }]
  }
  async removeDevice(userId: string, endpoint: string) {
    this.devices = this.devices.filter((d) => !(d.userId === userId && d.endpoint === endpoint))
  }
  async removeDeviceById(id: string) {
    this.devices = this.devices.filter((d) => d.id !== id)
  }
  async listDevices() {
    return this.devices.map((d) => ({ ...d }))
  }
  async claimDay(id: string, day: string) {
    const d = this.devices.find((x) => x.id === id)
    if (!d || (d.lastDay && d.lastDay >= day)) return false
    d.lastDay = day
    return true
  }
  async restoreDay(id: string, previous: string | null) {
    const d = this.devices.find((x) => x.id === id)
    if (d) d.lastDay = previous
  }
}

async function setup(now: string, transactions: Transaction[], result: PushResult = 'sent') {
  const repo = new MemoryRepository()
  await repo.saveTransactions('u1', transactions, [])
  const push = new MemoryPush()
  await push.saveDevice({ userId: 'u1', endpoint: 'https://web.push.apple.com/x', p256dh: '', auth: '', timeZone: 'Europe/London' })
  const sent: PushMessage[] = []
  const state = { now, result }
  const deps: DailySpendDeps = {
    sync: {
      repo,
      providerFor: () => {
        throw new Error('no bank in this test')
      },
      tokenKey: await importTokenKey(generateKeyBase64()),
      now: () => new Date(state.now),
    },
    push,
    send: async (_d, m) => {
      if (state.result === 'sent') sent.push(m)
      return state.result
    },
  }
  return { deps, push, sent, state, repo }
}

describe('when a day ends', () => {
  it('is midnight local time, in winter and summer', () => {
    expect(dayJustEnded(new Date('2026-12-11T00:00:05Z'), 'Europe/London')).toBe('2026-12-10')
    expect(dayJustEnded(new Date('2026-12-10T23:00:05Z'), 'Europe/London')).toBeNull()
    // British Summer Time: midnight in London is 23:00 UTC.
    expect(dayJustEnded(new Date('2026-07-10T23:00:05Z'), 'Europe/London')).toBe('2026-07-10')
    expect(dayJustEnded(new Date('2026-07-11T00:00:05Z'), 'Europe/London')).toBeNull()
    expect(dayJustEnded(new Date('2026-12-10T18:30:05Z'), 'Asia/Kolkata')).toBe('2026-12-10')
    expect(dayJustEnded(new Date('2027-01-01T00:00:05Z'), 'Europe/London')).toBe('2026-12-31')
  })
})

describe('the message', () => {
  const day = '2026-12-10'
  it('adds up only that day, like the app does', () => {
    const m = dailySpendMessage(
      [
        tx(-20_00, '2026-12-10T09:00:00Z'),
        tx(-12_92, '2026-12-10T23:59:00Z', { status: 'pending' }),
        tx(-99_00, '2026-12-09T23:59:00Z'),
        tx(-99_00, '2026-12-11T00:00:00Z'),
        tx(-500_00, '2026-12-10T10:00:00Z', { kind: 'transfer' }),
        tx(-40_00, '2026-12-10T10:00:00Z', { excluded: true }),
        tx(1000_00, '2026-12-10T10:00:00Z'),
      ],
      day,
      'Europe/London',
    )
    expect(m).toEqual({ title: 'You spent £32.92 yesterday', body: 'Thursday 10 December · 2 payments', tag: 'daily-spend' })
  })
  it('uses the local day, not the UTC day', () => {
    // 23:30 UTC on 10 July is already 11 July in London.
    expect(dailySpendMessage([tx(-5_00, '2026-07-10T23:30:00Z')], '2026-07-10', 'Europe/London')).toBeNull()
    expect(dailySpendMessage([tx(-5_00, '2026-07-10T23:30:00Z')], '2026-07-11', 'Europe/London')?.title).toBe('You spent £5.00 yesterday')
  })
  it('is silent when nothing was spent, or refunds cover it', () => {
    expect(dailySpendMessage([], day, 'Europe/London')).toBeNull()
    expect(dailySpendMessage([tx(-5_00, '2026-12-10T09:00:00Z'), tx(5_00, '2026-12-10T10:00:00Z', { kind: 'refund' })], day, 'Europe/London')).toBeNull()
  })
})

describe('the midnight job', () => {
  const spent = [tx(-20_00, '2026-12-10T09:00:00Z')]
  it('sends once, at midnight only', async () => {
    const { deps, sent, state } = await setup('2026-12-10T23:30:00Z', spent)
    expect((await sendDailySpend(deps)).due).toBe(0)
    state.now = '2026-12-11T00:00:05Z'
    expect(await sendDailySpend(deps)).toEqual({ due: 1, sent: 1, nothingSpent: 0, failed: 0 })
    state.now = '2026-12-11T00:30:05Z'
    expect((await sendDailySpend(deps)).due).toBe(0)
    expect(sent).toHaveLength(1)
  })
  it('sends nothing on a £0 day', async () => {
    const { deps, sent } = await setup('2026-12-11T00:00:05Z', [])
    expect(await sendDailySpend(deps)).toMatchObject({ due: 1, sent: 0, nothingSpent: 1 })
    expect(sent).toHaveLength(0)
  })
  it('tries again half an hour later if delivery fails, and forgets devices that are gone', async () => {
    const { deps, sent, state, push } = await setup('2026-12-11T00:00:05Z', spent, 'failed')
    expect((await sendDailySpend(deps)).failed).toBe(1)
    state.now = '2026-12-11T00:30:05Z'
    state.result = 'sent'
    expect((await sendDailySpend(deps)).sent).toBe(1)
    expect(sent).toHaveLength(1)
    state.now = '2026-12-12T00:00:05Z'
    state.result = 'gone'
    await deps.sync.repo.saveTransactions('u1', [tx(-1_00, '2026-12-11T09:00:00Z')], [])
    await sendDailySpend(deps)
    expect(push.devices).toHaveLength(0)
  })
  it('still sends when a bank refresh fails', async () => {
    const { deps, repo } = await setup('2026-12-11T00:00:05Z', spent)
    await repo.createConnection({ userId: 'u1', bank: 'monzo', provider: 'truelayer', status: 'connected', consentExpiresAt: null, providerConnectionId: null, lastSyncedAt: null, lastSyncError: null })
    expect((await sendDailySpend(deps)).sent).toBe(1)
    expect(repo.runs).toHaveLength(1)
  })
  it('only answers the scheduler', async () => {
    const { deps } = await setup('2026-12-11T00:00:05Z', spent)
    const handler = createDailySpendHandler({ cronSecret: 'secret', daily: deps })
    const call = (headers: Record<string, string>) => handler(new Request('https://x.supabase.co/functions/v1/daily-spend', { method: 'POST', headers }))
    expect((await call({})).status).toBe(401)
    expect((await call({ 'x-cron-secret': 'wrong' })).status).toBe(401)
    expect(await (await call({ 'x-cron-secret': 'secret' })).json()).toMatchObject({ sent: 1 })
    expect((await createDailySpendHandler({ cronSecret: null, daily: deps })(new Request('https://x/', { method: 'POST' }))).status).toBe(401)
  })
})

describe('turning it on and off', () => {
  const subscription = { endpoint: 'https://web.push.apple.com/phone', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }
  async function makeBank(result: PushResult = 'sent', configured = true) {
    const { deps, push, sent } = await setup('2026-12-10T12:00:00Z', [], result)
    push.devices = []
    const handler = createBankHandler({
      sync: deps.sync,
      provider: 'truelayer',
      environment: 'sandbox',
      callbackUrl: 'https://x/',
      cronSecret: null,
      getUserId: async (a) => (a === 'Bearer one' ? 'u1' : a === 'Bearer two' ? 'u2' : null),
      ...(configured ? { push: { repo: push, send: deps.send } } : {}),
    })
    const call = (body: unknown, token = 'one') =>
      handler(new Request('https://x/bank', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }))
    return { call, push, sent }
  }
  const on = { action: 'push_subscribe', subscription, timeZone: 'Europe/London', welcome: true }

  it('saves the device and sends a test message once', async () => {
    const { call, push, sent } = await makeBank()
    expect((await call(on)).status).toBe(200)
    expect((await call({ ...on, welcome: false, timeZone: 'Europe/Paris' })).status).toBe(200)
    expect(push.devices).toMatchObject([{ userId: 'u1', timeZone: 'Europe/Paris' }])
    expect(sent.map((m) => m.title)).toEqual(['Daily spending is on'])
  })
  it('does not stay on if the test message fails', async () => {
    const { call, push } = await makeBank('failed')
    expect((await call(on)).status).toBe(502)
    expect(push.devices).toHaveLength(0)
  })
  it('rejects strangers, fake addresses and bad time zones', async () => {
    const { call, push } = await makeBank()
    expect((await call(on, 'nobody')).status).toBe(401)
    expect((await call({ ...on, subscription: { ...subscription, endpoint: 'https://evil.com/' } })).status).toBe(400)
    expect((await call({ ...on, subscription: null })).status).toBe(400)
    expect((await call({ ...on, timeZone: 'Moon/Crater' })).status).toBe(400)
    expect(push.devices).toHaveLength(0)
    expect((await (await makeBank('sent', false)).call(on)).status).toBe(503)
  })
  it("only lets you remove your own device", async () => {
    const { call, push } = await makeBank()
    await call(on)
    await call({ action: 'push_unsubscribe', endpoint: subscription.endpoint }, 'two')
    expect(push.devices).toHaveLength(1)
    await call({ action: 'push_unsubscribe', endpoint: subscription.endpoint })
    expect(push.devices).toHaveLength(0)
  })
})

describe('web push', () => {
  it('matches the worked example in RFC 8291', async () => {
    const out = await encryptForDevice(
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      {
        salt: 'DGv6ra1nlYgDCS1FRnbzlw',
        publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
        privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
      },
    )
    expect(toBase64Url(out)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    )
  })
  it('signs a valid VAPID token for the push service', async () => {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair
    const publicKey = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
    const privateKey = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d!
    const header = await vapidHeader('https://web.push.apple.com/abc', { publicKey, privateKey, subject: 'https://example.com' }, new Date('2026-12-11T00:00:00Z'))
    const [h, p, s] = /t=([^,]+)/.exec(header)![1].split('.')
    expect(JSON.parse(new TextDecoder().decode(fromBase64Url(p)))).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'https://example.com' })
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, fromBase64Url(s), new TextEncoder().encode(`${h}.${p}`))).toBe(true)
  })
  it('only contacts real push services', async () => {
    expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true)
    expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true)
    for (const bad of ['http://web.push.apple.com/a', 'https://push.apple.com.evil.com/a', 'https://evilpush.apple.com.co/', 'https://169.254.169.254/', 'https://user@web.push.apple.com/', 'nonsense']) {
      expect(isPushEndpoint(bad)).toBe(false)
    }
    const never = (() => {
      throw new Error('must not be called')
    }) as unknown as typeof fetch
    expect(await sendPush({ endpoint: 'https://evil.com/', p256dh: '', auth: '' }, { title: '', body: '', tag: 'x' }, { publicKey: '', privateKey: '', subject: '' }, never)).toBe('gone')
  })
})
