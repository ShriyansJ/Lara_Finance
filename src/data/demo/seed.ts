/**
 * DEMO DATA GENERATOR — SAMPLE DATA ONLY.
 *
 * Produces a realistic but entirely fictional 13-month history for three UK
 * banks so the interface can be explored before any real bank is connected.
 * It is deterministic (seeded) and generated relative to "today".
 *
 * Used by the automated tests, and by the optional, clearly-labelled "sample data"
 * the user can load to explore the app (Settings → Data). Never mixed with real data.
 */
import { addDays, addMonths, getDate, getDay, setDate, startOfDay, startOfMonth, subMonths } from 'date-fns'
import type { Account, BankConnection } from '@/domain/types'
import type { ProviderTransaction } from '@/domain/pipeline'

function mulberry32(seed: number) {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a 32-bit hash — stable ids and per-day seeds. */
function hash(str: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

const ymd = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`

export interface DemoDataset {
  connections: BankConnection[]
  accounts: Account[]
  transactions: ProviderTransaction[]
}

export function generateDemoData(now = new Date()): DemoDataset {
  // A fresh generator per day / month keeps history stable as "today" moves,
  // so re-syncing demo data exercises de-duplication instead of creating noise.
  let rand = mulberry32(20261208)
  const reseed = (key: string) => {
    rand = mulberry32(hash(key))
  }
  const between = (min: number, max: number) => Math.round(min + rand() * (max - min))
  const chance = (p: number) => rand() < p
  const pick = <T,>(arr: T[]) => arr[Math.floor(rand() * arr.length)]
  const iso = (d: Date) => d.toISOString()
  const at = (day: Date, hour = between(7, 22), minute = between(0, 59)) => {
    const d = new Date(day)
    d.setHours(hour, minute, between(0, 59), 0)
    return d
  }

  const syncedRecently = new Date(now.getTime() - 1000 * 60 * 23)
  const connections: BankConnection[] = [
    { id: 'conn_monzo', bank: 'monzo', provider: 'demo', status: 'connected', consentExpiresAt: iso(addDays(now, 64)), lastSyncedAt: iso(syncedRecently), lastSyncError: null, createdAt: iso(subMonths(now, 13)) },
    { id: 'conn_revolut', bank: 'revolut', provider: 'demo', status: 'connected', consentExpiresAt: iso(addDays(now, 41)), lastSyncedAt: iso(new Date(now.getTime() - 1000 * 60 * 47)), lastSyncError: null, createdAt: iso(subMonths(now, 13)) },
    { id: 'conn_santander', bank: 'santander', provider: 'demo', status: 'expiring_soon', consentExpiresAt: iso(addDays(now, 5)), lastSyncedAt: iso(new Date(now.getTime() - 1000 * 60 * 60 * 3)), lastSyncError: null, createdAt: iso(subMonths(now, 13)) },
  ]

  const accounts: Account[] = [
    { id: 'acc_monzo_current', connectionId: 'conn_monzo', bank: 'monzo', name: 'Personal Account', type: 'current', currency: 'GBP', balanceMinor: 128437, mask: '4821', includeInTotals: true, lastSyncedAt: connections[0].lastSyncedAt },
    { id: 'acc_revolut_gbp', connectionId: 'conn_revolut', bank: 'revolut', name: 'GBP Account', type: 'current', currency: 'GBP', balanceMinor: 21655, mask: '0193', includeInTotals: true, lastSyncedAt: connections[1].lastSyncedAt },
    { id: 'acc_revolut_eur', connectionId: 'conn_revolut', bank: 'revolut', name: 'EUR Account', type: 'current', currency: 'EUR', balanceMinor: 14280, mask: '0193', includeInTotals: true, lastSyncedAt: connections[1].lastSyncedAt },
    { id: 'acc_santander_current', connectionId: 'conn_santander', bank: 'santander', name: 'Everyday Current Account', type: 'current', currency: 'GBP', balanceMinor: 186212, mask: '7710', includeInTotals: true, lastSyncedAt: connections[2].lastSyncedAt },
    { id: 'acc_santander_saver', connectionId: 'conn_santander', bank: 'santander', name: 'Easy Access Saver', type: 'savings', currency: 'GBP', balanceMinor: 642500, mask: '3305', includeInTotals: true, lastSyncedAt: connections[2].lastSyncedAt },
  ]

  const txs: ProviderTransaction[] = []
  const today = startOfDay(now)
  const add = (
    accountId: string,
    when: Date,
    amountMinor: number,
    merchantName: string,
    description: string,
    currency = 'GBP',
  ) => {
    if (when > now) return
    const id = hash(`${accountId}|${when.toISOString()}|${amountMinor}|${merchantName}`)
    const ageHours = (now.getTime() - when.getTime()) / 36e5
    // Card payments from the last ~36 hours are still pending (like a real bank feed).
    const pending = ageHours < 36 && amountMinor < 0 && !accountId.startsWith('acc_santander') && id % 10 < 7
    txs.push({
      accountId,
      providerTxId: `demo_${accountId.split('_')[1]}_${id.toString(36)}`,
      status: pending ? 'pending' : 'booked',
      bookedAt: iso(when),
      amountMinor,
      currency,
      merchantName,
      description,
    })
  }

  const M = 'acc_monzo_current'
  const RG = 'acc_revolut_gbp'
  const RE = 'acc_revolut_eur'
  const S = 'acc_santander_current'
  const SAV = 'acc_santander_saver'

  const start = startOfMonth(subMonths(now, 12))
  const travelMonth = startOfMonth(subMonths(now, 4)) // a trip to Lisbon/Paris

  // ---- Monthly fixed flows -------------------------------------------------
  for (let m = start; m <= now; m = addMonths(m, 1)) {
    reseed(`month:${ymd(m)}`)
    const monthsAgo = Math.round((startOfMonth(now).getTime() - m.getTime()) / (30.44 * 864e5))
    const day = (d: number) => setDate(m, Math.min(d, 28))

    // Salary (pay rise 6 months ago)
    add(S, at(day(25), 6, 12), monthsAgo > 6 ? 315000 : 328000, 'Northwind Analytics Ltd', 'NORTHWIND ANALYTICS LTD SALARY BACS')
    // Rent, bills
    add(S, at(day(1), 9, 2), -95000, 'Harbourside Lettings', 'HARBOURSIDE LETTINGS RENT STO')
    const winter = [10, 11, 0, 1, 2].includes(m.getMonth())
    add(S, at(day(5), 8, 30), -(winter ? between(9200, 11800) : between(5200, 7400)), 'Octopus Energy', 'OCTOPUS ENERGY DD')
    add(S, at(day(7), 8, 30), -3450, 'Thames Water', 'THAMES WATER DD')
    if (m.getMonth() !== 1 && m.getMonth() !== 2) add(S, at(day(1), 8, 15), -14200, 'Council Tax', 'CITY COUNCIL TAX DD')
    add(S, at(day(18), 8, 30), -3200, 'Virgin Media', 'VIRGIN MEDIA DD')
    add(M, at(day(12), 6, 5), -2200, 'EE', 'EE LIMITED MOBILE')

    // Internal transfers
    add(S, at(day(26), 7, 40), -100000, 'Transfer to Monzo', 'FASTER PAYMENT TO MONZO')
    add(M, at(day(26), 7, 41), 100000, 'Transfer from Santander', 'Faster payment from Santander')
    add(S, at(day(26), 7, 45), -30000, 'Transfer to Easy Access Saver', 'TRANSFER TO SAVINGS 3305')
    add(SAV, at(day(26), 7, 45), 30000, 'Transfer from Everyday Current', 'TRANSFER FROM 7710')
    add(M, at(day(2), 12, 10), -15000, 'Revolut', 'Top up to Revolut')
    add(RG, at(day(2), 12, 10), 15000, 'Top up from Monzo', 'Top-up by card')
    if (monthsAgo % 3 === 0) add(SAV, at(day(28), 3, 0), between(1400, 1900), 'Interest', 'INTEREST PAID')

    // Subscriptions
    add(M, at(day(9), 4, 12), -1199, 'Spotify', 'SPOTIFY P2A4F1C9')
    add(M, at(day(15), 4, 20), -1099, 'Netflix', 'NETFLIX.COM')
    add(M, at(day(21), 3, 55), -899, 'Amazon Prime', 'AMAZON PRIME*2K4LM')
    add(M, at(day(3), 5, 1), -299, 'Apple iCloud', 'APPLE.COM/BILL ICLOUD')
    add(RG, at(day(1), 6, 0), -2499, 'PureGym', 'PUREGYM LTD MEMBERSHIP')
    add(RG, at(day(20), 5, 30), -1499, 'Xbox Game Pass', 'MICROSOFT*XBOX GAME PASS')
    if (monthsAgo <= 4) add(M, at(day(11), 4, 0), -799, 'Audible', 'AUDIBLE UK')
    if (monthsAgo >= 6) add(M, at(day(17), 4, 0), -799, 'Disney+', 'DISNEY PLUS') // cancelled 6 months ago
  }

  // ---- Day-to-day spending ------------------------------------------------
  const groceries = [['Tesco', 'TESCO STORES 3211'], ["Sainsbury's", "SAINSBURY'S S/MKT"], ['Aldi', 'ALDI 112'], ['Lidl', 'LIDL GB LONDON'], ['Co-op', 'CO-OP GROUP FOOD']]
  const eatingOut = [['Pret A Manger', 'PRET A MANGER'], ['Greggs', 'GREGGS PLC'], ["Nando's", "NANDO'S"], ['Wagamama', 'WAGAMAMA LTD'], ["McDonald's", 'MCDONALDS 1123'], ['Costa Coffee', 'COSTA COFFEE'], ['Five Guys', 'FIVE GUYS']]
  const takeaways = [['Deliveroo', 'DELIVEROO.CO.UK'], ['Uber Eats', 'UBER *EATS'], ['Just Eat', 'JUST EAT.CO.UK']]
  const shopping = [['Amazon', 'AMZN MKTP UK*2B7'], ['Amazon', 'AMAZON.CO.UK*HX3'], ['ASOS', 'ASOS.COM'], ['Argos', 'ARGOS LTD'], ['IKEA', 'IKEA LTD'], ['Uniqlo', 'UNIQLO UK']]
  const transport = [['TfL', 'TFL TRAVEL CH'], ['TfL', 'TFL TRAVEL CH'], ['Uber', 'UBER *TRIP'], ['Trainline', 'TRAINLINE.COM']]

  for (let d = start; d <= today; d = addDays(d, 1)) {
    reseed(`day:${ymd(d)}`)
    const weekend = getDay(d) === 0 || getDay(d) === 6
    const inTrip = d >= addDays(travelMonth, 9) && d <= addDays(travelMonth, 14)

    if (inTrip) {
      if (chance(0.9)) add(RE, at(d, 13), -between(1400, 4200), pick(['Pastelaria Aurora', 'Café do Rio', 'Le Petit Zinc', 'Taberna Lisboa']), 'Card payment', 'EUR')
      if (chance(0.6)) add(RE, at(d, 19), -between(800, 2600), pick(['Pingo Doce', 'Carrefour City', 'Uber']), 'Card payment', 'EUR')
      if (chance(0.3)) add(RE, at(d, 16), -between(1500, 3500), 'Museu Nacional', 'Tickets', 'EUR')
      continue
    }

    if (chance(weekend ? 0.55 : 0.32)) {
      const [name, desc] = pick(groceries)
      add(chance(0.8) ? M : S, at(d), -between(weekend ? 2400 : 650, weekend ? 7800 : 2800), name, desc)
    }
    if (chance(weekend ? 0.5 : 0.38)) {
      const [name, desc] = pick(eatingOut)
      const big = name === "Nando's" || name === 'Wagamama' || name === 'Five Guys'
      add(M, at(d, between(8, 21)), -(big ? between(1500, 3400) : between(320, 980)), name, desc)
    }
    if (chance(weekend ? 0.3 : 0.1)) {
      const [name, desc] = pick(takeaways)
      add(M, at(d, between(18, 22)), -between(1450, 3600), name, desc)
    }
    if (!weekend && chance(0.75)) {
      const [name, desc] = pick(transport)
      const amount = name === 'TfL' ? between(280, 850) : name === 'Uber' ? between(900, 2400) : between(2500, 8900)
      add(name === 'Trainline' ? RG : M, at(d, between(7, 9)), -amount, name, desc)
    }
    if (chance(0.085)) {
      const [name, desc] = pick([['Shell', 'SHELL 4412'], ['BP', 'BP SERVICE STN'], ['Esso', 'ESSO TEXACO']])
      add(S, at(d), -between(4200, 7100), name, desc)
    }
    if (chance(0.13)) {
      const [name, desc] = pick(shopping)
      add(chance(0.7) ? M : RG, at(d), -between(799, 6400), name, desc)
    }
    if (chance(0.04)) add(M, at(d, 19), -between(1050, 2400), pick(['ODEON Cinemas', 'Everyman Cinema']), 'CINEMA TICKETS')
    if (chance(0.012)) add(M, at(d, 11), -between(3500, 9500), 'Ticketmaster', 'TICKETMASTER UK')
    if (chance(0.04)) {
      const [name, desc] = pick([['Steam', 'STEAMPOWERED.COM'], ['PlayStation Store', 'PLAYSTATIONNETWORK']])
      add(RG, at(d, 22), -between(499, 4999), name, desc)
    }
    if (chance(0.06)) {
      const [name, desc] = pick([['Boots', 'BOOTS 1182'], ['Superdrug', 'SUPERDRUG STORES']])
      add(M, at(d), -between(395, 2250), name, desc)
    }
    if (chance(0.008)) add(M, at(d, 20), -between(1299, 1999), 'Udemy', 'UDEMY ONLINE COURSES')
    if (chance(0.015)) add(M, at(d, 14), -between(450, 1200), 'SQ *Riverside Market', 'SQ *RIVERSIDE MARKET 22')
    if (chance(0.012)) add(M, at(d, 15), -1800, 'SumUp *JD Barbers', 'SUMUP *JD BARBERS')
    if (getDate(d) === 14 && chance(0.4)) add(M, at(d, 18), between(1000, 3000), 'J Patel', 'Faster payment — dinner')
  }

  // ---- Travel bookings & refunds ------------------------------------------
  reseed('one-offs')
  add(RG, at(addDays(travelMonth, -20), 20), -8640, 'Ryanair', 'RYANAIR DAC')
  add(RG, at(addDays(travelMonth, -18), 21), -32400, 'Booking.com', 'BOOKING.COM HOTEL')
  add(RG, at(addDays(travelMonth, 8), 9), -40000, 'Exchanged to EUR', 'Exchanged to EUR')
  add(RE, at(addDays(travelMonth, 8), 9), 47060, 'Exchanged from GBP', 'Exchanged from GBP')
  add(M, at(addDays(startOfMonth(subMonths(now, 2)), 3), 14), -5999, 'ASOS', 'ASOS.COM')
  add(M, at(addDays(startOfMonth(subMonths(now, 2)), 12), 10), 5999, 'ASOS', 'ASOS.COM REFUND')
  add(M, at(addDays(startOfMonth(subMonths(now, 1)), 6), 16), -3499, 'Amazon', 'AMZN MKTP UK*9QH')
  add(M, at(addDays(startOfMonth(subMonths(now, 1)), 15), 11), 3499, 'Amazon', 'AMAZON REFUND')
  add(S, at(addDays(startOfMonth(subMonths(now, 7)), 10), 9), -8499, 'Microsoft 365', 'MICROSOFT 365 PERSONAL ANNUAL')

  txs.sort((a, b) => a.bookedAt.localeCompare(b.bookedAt))
  return { connections, accounts, transactions: txs }
}
