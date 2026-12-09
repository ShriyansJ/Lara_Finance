/**
 * Core domain model.
 *
 * These types are deliberately platform-agnostic (no React, no Tauri, no
 * Supabase) so they can be shared by the desktop app, a future web app and
 * backend functions. They map 1:1 onto the PostgreSQL schema planned for
 * Phase 2.
 *
 * MONEY RULE: every monetary value is an integer number of *minor units*
 * (pence, cents). Never store or add floating-point pounds.
 */

/** ISO 4217 currency code, e.g. "GBP", "EUR", "USD". */
export type CurrencyCode = string

export type BankId =
  | 'monzo'
  | 'revolut'
  | 'santander'
  | 'starling'
  | 'natwest'
  | 'lloyds'
  | 'hsbc'
  | 'nationwide'
  | 'barclays'
  | 'chase'
  | 'manual'

/**
 * Banks that can be connected through Open Banking (TrueLayer). Chase UK is not
 * available through Open Banking, so it is statement-import / manual only.
 */
export const OPEN_BANKING_BANKS = ['monzo', 'revolut', 'santander', 'starling', 'natwest', 'lloyds', 'hsbc', 'nationwide', 'barclays'] as const
export type ConnectableBank = (typeof OPEN_BANKING_BANKS)[number]
export const isConnectableBank = (bank: string): bank is ConnectableBank => (OPEN_BANKING_BANKS as readonly string[]).includes(bank)

/** Where data for a connection comes from. `demo` only appears in test fixtures. */
export type ProviderId = 'truelayer' | 'csv' | 'manual' | 'demo'

export type ConnectionStatus =
  | 'connected'
  | 'expiring_soon'
  | 'expired'
  | 'error'
  | 'disconnected'

export interface BankConnection {
  id: string
  bank: BankId
  provider: ProviderId
  status: ConnectionStatus
  /** When the user's Open Banking consent ends (typically 90 days, renewable). */
  consentExpiresAt: string | null
  lastSyncedAt: string | null
  lastSyncError: string | null
  createdAt: string
}

export type AccountType = 'current' | 'savings' | 'credit_card' | 'cash'

export interface Account {
  id: string
  /** Null for accounts you add yourself (manual entries / CSV imports). */
  connectionId: string | null
  bank: BankId
  name: string
  type: AccountType
  currency: CurrencyCode
  /** Balance as reported by the provider, in minor units of `currency`. */
  balanceMinor: number
  /** When the balance was last reported (bank sync, CSV import or manual edit). */
  balanceUpdatedAt?: string | null
  /** Last 4 digits only. Full account numbers are never stored. */
  mask: string | null
  includeInTotals: boolean
  lastSyncedAt: string | null
  /** Hand-tracked account whose balance follows transfers on a connected account (see domain/tracking.ts). */
  tracking?: BalanceTracking | null
}

/** Keeps a hand-tracked account (e.g. Revolut Savings) up to date from transfers on a connected account. */
export interface BalanceTracking {
  /** The connected account where "To Savings" / "From Savings" appear. */
  sourceAccountId: string
  /** Lower-cased merchant names of those transfers. */
  labels: string[]
  /** Balance you confirmed, and when. Transfers after this time are applied on top. */
  anchorMinor: number
  anchorAt: string
}

/**
 * How a transaction is treated in calculations. This is separate from its
 * category: an incoming payment is NOT automatically income.
 */
export type TransactionKind = 'expense' | 'income' | 'transfer' | 'refund'

export type TransactionStatus = 'pending' | 'booked'

/** How the category was decided — used for the confidence score and audit trail. */
export type CategorySource = 'user' | 'merchant_rule' | 'builtin_merchant' | 'keyword' | 'pattern' | 'ai' | 'fallback'

export interface Transaction {
  id: string
  accountId: string
  /**
   * The provider's stable transaction id. Together with `accountId` this is the
   * de-duplication key: (account_id, provider_tx_id) is UNIQUE in the database.
   * `null` for manually-added transactions.
   */
  providerTxId: string | null
  status: TransactionStatus
  /** ISO-8601 timestamp in UTC. Displayed in the user's local time zone. */
  bookedAt: string
  /** Signed amount in the account currency's minor units. Negative = money out. */
  amountMinor: number
  currency: CurrencyCode
  /** Signed amount converted to the user's base currency (GBP) for reporting. */
  baseAmountMinor: number
  merchantName: string
  description: string
  categoryId: string
  categorySource: CategorySource
  /** 0–1. Below the review threshold the transaction is flagged for review. */
  confidence: number
  needsReview: boolean
  kind: TransactionKind
  /** Excluded from spending/income calculations (e.g. reimbursed work expense). */
  excluded: boolean
  /** Marked as personal (vs. shared/work). Informational. */
  personal: boolean
  notes: string
  isManual: boolean
  /** Other leg of an internal transfer between the user's own accounts. */
  transferPairId: string | null
  /** Set when the transaction came from a CSV import (lets you undo the import). */
  importBatchId: string | null
  createdAt: string
  updatedAt: string
}

export type ImportSource = 'monzo_csv' | 'revolut_csv' | 'santander_txt' | 'generic_csv'

export interface ImportBatch {
  id: string
  accountId: string
  source: ImportSource
  fileName: string
  rowCount: number
  inserted: number
  duplicates: number
  createdAt: string
}

export interface Category {
  id: string
  name: string
  /** lucide-react icon name */
  icon: string
  /** CSS colour */
  color: string
  group: 'spending' | 'income' | 'transfer'
  isDefault: boolean
}

export interface MerchantRule {
  id: string
  /** Normalised merchant key (see `merchantKey()`). */
  merchantKey: string
  merchantLabel: string
  categoryId: string
  createdAt: string
}

export type BudgetPeriod = 'monthly' | 'weekly'

export interface Budget {
  id: string
  categoryId: string
  period: BudgetPeriod
  limitMinor: number
  createdAt: string
}

export type SubscriptionFrequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly'
export type SubscriptionStatus = 'detected' | 'confirmed' | 'dismissed'

/** User decisions about a detected recurring payment, keyed by merchant. */
export interface SubscriptionOverride {
  merchantKey: string
  status: SubscriptionStatus
  name?: string
  amountMinor?: number
  frequency?: SubscriptionFrequency
}

export interface Subscription {
  merchantKey: string
  name: string
  categoryId: string
  /** Typical charge, positive, in base currency minor units. */
  amountMinor: number
  frequency: SubscriptionFrequency
  lastPaymentAt: string
  /** ALWAYS an estimate — derived from the historic interval. */
  nextExpectedAt: string
  occurrences: number
  confidence: number
  status: SubscriptionStatus
  accountId: string
  transactionIds: string[]
}

export type ThemePreference = 'dark' | 'light' | 'system'

export interface UserSettings {
  theme: ThemePreference
  baseCurrency: CurrencyCode
  weekStartsOn: 0 | 1
  syncIntervalHours: number
  autoSync: boolean
  aiEnabled: boolean
  /** Send merchant names to the AI. Descriptions/notes/account numbers are never sent. */
  aiShareMerchantNames: boolean
  aiAutoCategorise: boolean
  /** Budget warning threshold as a whole percentage (e.g. 80). */
  budgetWarningPercent: number
  /** Below this confidence an automatic category is flagged for review (0–1). */
  reviewThreshold: number
}

/** local = this computer only; live = your Supabase cloud database. */
export type DataMode = 'local' | 'live'
