import { format } from 'date-fns'
import type { Account, Category, Transaction } from '@/domain/types'
import { minorToDecimalString } from './money'

/** RFC-4180 escaping + guard against CSV formula injection in spreadsheet apps. */
export function csvCell(value: string | number | boolean | null | undefined): string {
  let s = value == null ? '' : String(value)
  const numeric = /^-?\d+(\.\d+)?$/.test(s)
  if (!numeric && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function transactionsToCsv(transactions: Transaction[], accounts: Account[], categories: Category[]): string {
  const acc = new Map(accounts.map((a) => [a.id, a]))
  const cat = new Map(categories.map((c) => [c.id, c]))
  const header = ['Date', 'Time', 'Merchant', 'Description', 'Amount', 'Currency', 'Amount (GBP)', 'Category', 'Type', 'Status', 'Account', 'Bank', 'Excluded', 'Notes', 'Transaction ID']
  const rows = transactions.map((t) => {
    const d = new Date(t.bookedAt)
    const a = acc.get(t.accountId)
    return [
      format(d, 'yyyy-MM-dd'),
      format(d, 'HH:mm'),
      t.merchantName,
      t.description,
      minorToDecimalString(t.amountMinor, t.currency),
      t.currency,
      minorToDecimalString(t.baseAmountMinor, 'GBP'),
      cat.get(t.categoryId)?.name ?? t.categoryId,
      t.kind,
      t.status,
      a?.name ?? '',
      a?.bank ?? '',
      t.excluded ? 'yes' : 'no',
      t.notes,
      t.providerTxId ?? t.id,
    ].map(csvCell).join(',')
  })
  return [header.join(','), ...rows].join('\r\n')
}

/** Trigger a file download (works in the browser and in the Tauri WebView). */
export function downloadFile(filename: string, content: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob(['\ufeff', content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
