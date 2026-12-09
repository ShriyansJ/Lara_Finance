import { describe, expect, it } from 'vitest'
import { buildPreview, cleanMerchant, parseAmount, parseStatementDate, readStatement } from './csvImport'
import { importProviderTransactions } from '@/domain/pipeline'

const MONZO = `Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description,Category split,Money Out,Money In
tx_0000AAA,01/11/2026,08:12:03,Card payment,Pret A Manger,🥪,Eating out,-4.25,GBP,-4.25,GBP,,,,PRET A MANGER LONDON GBR,,-4.25,
tx_0000AAB,02/11/2026,19:40:00,Card payment,Mystery Shop,,Groceries,-12.00,GBP,-12.00,GBP,,,,MYSTERY SHOP,,-12.00,
tx_0000AAC,25/11/2026,06:00:00,Faster payment,Northwind Analytics,,Income,"3,150.00",GBP,"3,150.00",GBP,,,,SALARY NOV,,,3150.00
tx_0000AAD,26/11/2026,07:00:00,Pot transfer,Savings,,Savings,-200.00,GBP,-200.00,GBP,,,,Transfer to pot,,-200.00,`

const REVOLUT = `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
Topup,Current,2026-11-02 12:10:00,2026-11-02 12:10:05,Top-Up by *4821,150.00,0.00,GBP,COMPLETED,366.55
Card Payment,Current,2026-11-03 18:22:10,2026-11-04 09:01:00,Steam,-12.99,0.00,GBP,COMPLETED,353.56
Card Payment,Current,2026-11-05 10:00:00,,Uber,-8.40,0.00,GBP,PENDING,
Card Payment,Current,2026-11-05 11:00:00,,Dodgy Shop,-99.00,0.00,GBP,DECLINED,
Exchange,Current,2026-11-06 09:00:00,2026-11-06 09:00:01,Exchanged to EUR,-100.00,0.50,GBP,COMPLETED,253.06`

const SANTANDER = `From: 01/11/2026 to 30/11/2026\r
\r
Account: XXXX XXXX XXXX 7710\r
\r
Date: 05/11/2026\r
Description: DIRECT DEBIT PAYMENT TO OCTOPUS ENERGY REF A-1234, MANDATE NO 0012\r
Amount: -78.20 \r
Balance: 1,862.12 \r
\r
Date: 05/11/2026\r
Description: CARD PAYMENT TO TESCO STORES 3211,12.34 GBP, RATE 1.00/GBP ON 03-11-2026\r
Amount: -12.34 \r
Balance: 1,940.32 \r
\r
Date: 05/11/2026\r
Description: CARD PAYMENT TO TESCO STORES 3211,12.34 GBP, RATE 1.00/GBP ON 03-11-2026\r
Amount: -12.34 \r
Balance: 1,952.66 \r
`

const GENERIC = `Date,Details,Paid out,Paid in,Balance
14/11/2026,LOCAL BAKERY LTD,3.50,,100.00
15/11/2026,REFUND FROM ARGOS,,20.00,120.00`

describe('value parsing', () => {
  it('parses UK bank amounts without floating point', () => {
    expect(parseAmount('£1,234.56')).toBe(123456)
    expect(parseAmount('(45.00)')).toBe(-4500)
    expect(parseAmount('12.00 DR')).toBe(-1200)
    expect(parseAmount('-0.10')).toBe(-10)
    expect(parseAmount('1.234,56')).toBe(123456)
    expect(parseAmount('abc')).toBeNull()
  })
  it('parses UK dates as day/month', () => {
    const iso = parseStatementDate('03/11/2026', '14:05', 'dmy')!
    const d = new Date(iso)
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 10, 3, 14])
    expect(parseStatementDate('31/02/2026', undefined, 'dmy')).toBeNull()
  })
  it('cleans bank descriptions into merchant names', () => {
    expect(cleanMerchant('CARD PAYMENT TO TESCO STORES 3211,12.34 GBP')).toBe('Tesco Stores 3211')
    expect(cleanMerchant('DIRECT DEBIT PAYMENT TO OCTOPUS ENERGY REF A-1234, MANDATE NO 0012')).toBe('Octopus Energy')
  })
})

describe('Monzo CSV', () => {
  const { table, source, mapping } = readStatement(MONZO)
  const rows = buildPreview(table, mapping, source, 'acc1', 'GBP')
  it('detects the format and parses every row', () => {
    expect(source).toBe('monzo_csv')
    expect(rows.every((r) => r.ok)).toBe(true)
    expect(rows[0].tx).toMatchObject({ merchantName: 'Pret A Manger', amountMinor: -425, providerTxId: 'monzo_csv:tx_0000AAA' })
    expect(rows[2].tx?.amountMinor).toBe(315000)
  })
  it("uses Monzo's category as a hint only when our rules don't know the merchant", () => {
    const res = importProviderTransactions([], rows.map((r) => r.tx!), { rules: [], reviewThreshold: 0.6, dropStalePending: false })
    const byName = Object.fromEntries(res.transactions.map((t) => [t.merchantName, t]))
    expect(byName['Pret A Manger'].categoryId).toBe('eating_out')
    expect(byName['Mystery Shop']).toMatchObject({ categoryId: 'groceries', categorySource: 'pattern' })
    expect(byName['Savings'].kind).toBe('transfer')
  })
})

describe('Revolut CSV', () => {
  const { table, source, mapping } = readStatement(REVOLUT)
  const rows = buildPreview(table, mapping, source, 'acc2', 'GBP')
  it('handles pending, declined and fees', () => {
    expect(source).toBe('revolut_csv')
    expect(rows[2]).toMatchObject({ ok: true, tx: { status: 'pending', amountMinor: -840 } })
    expect(rows[3]).toMatchObject({ ok: false, skipped: true })
    expect(rows[4].tx?.amountMinor).toBe(-10050)
    expect(rows[1].balanceMinor).toBe(35356)
  })
})

describe('Santander text statement', () => {
  const { table, source, mapping } = readStatement(SANTANDER)
  const rows = buildPreview(table, mapping, source, 'acc3', 'GBP')
  it('parses blocks and keeps genuinely repeated payments', () => {
    expect(source).toBe('santander_txt')
    expect(rows).toHaveLength(3)
    expect(rows[0].tx).toMatchObject({ merchantName: 'Octopus Energy', amountMinor: -7820 })
    expect(rows[0].balanceMinor).toBe(186212)
    const ids = new Set(rows.map((r) => r.tx!.providerTxId))
    expect(ids.size).toBe(3)
  })
})

describe('generic CSV + re-import', () => {
  it('maps paid in / paid out columns', () => {
    const { table, source, mapping } = readStatement(GENERIC)
    expect(source).toBe('generic_csv')
    const rows = buildPreview(table, mapping, source, 'acc4', 'GBP')
    expect(rows.map((r) => r.tx?.amountMinor)).toEqual([-350, 2000])
  })
  it('importing the same file twice adds nothing', () => {
    const { table, source, mapping } = readStatement(SANTANDER)
    const incoming = buildPreview(table, mapping, source, 'acc3', 'GBP').map((r) => r.tx!)
    const opts = { rules: [], reviewThreshold: 0.6, dropStalePending: false }
    const first = importProviderTransactions([], incoming, opts)
    const again = importProviderTransactions(first.transactions, buildPreview(table, mapping, source, 'acc3', 'GBP').map((r) => r.tx!), opts)
    expect(first.inserted).toBe(3)
    expect(again.inserted).toBe(0)
  })
})

describe('balances and own-bank transfers', () => {
  it('treats a payment to one of your other banks as a likely transfer', () => {
    const { table, source, mapping } = readStatement('Date,Description,Amount\n26/11/2026,FASTER PAYMENT TO MONZO REF SPENDING,-1000.00')
    const rows = buildPreview(table, mapping, source, 'a', 'GBP')
    const res = importProviderTransactions([], rows.map((r) => r.tx!), { rules: [], reviewThreshold: 0.6, dropStalePending: false })
    expect(res.transactions[0]).toMatchObject({ kind: 'transfer', needsReview: true })
  })
})
