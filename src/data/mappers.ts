/**
 * Conversion between the app's domain objects (camelCase) and database rows
 * (snake_case). Pure functions — unit tested in mappers.test.ts.
 */
import type {
  Account,
  BankConnection,
  Budget,
  Category,
  ImportBatch,
  MerchantRule,
  SubscriptionOverride,
  Transaction,
  UserSettings,
} from '@/domain/types'
import { parseTracking } from '../domain/tracking'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>

const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v))

export const toTransaction = (r: Row, note?: string): Transaction => ({
  id: r.id,
  accountId: r.account_id,
  providerTxId: r.provider_tx_id,
  status: r.status,
  bookedAt: new Date(r.booked_at).toISOString(),
  amountMinor: num(r.amount_minor),
  currency: r.currency,
  baseAmountMinor: num(r.base_amount_minor),
  merchantName: r.merchant_name,
  description: r.description ?? '',
  categoryId: r.category_id,
  categorySource: r.category_source,
  confidence: num(r.confidence),
  needsReview: r.needs_review,
  kind: r.kind,
  excluded: r.excluded,
  personal: r.personal,
  notes: note ?? '',
  isManual: r.is_manual,
  transferPairId: r.transfer_pair_id,
  importBatchId: r.import_batch_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})

export const fromTransaction = (t: Transaction, userId: string): Row => ({
  id: t.id,
  user_id: userId,
  account_id: t.accountId,
  provider_tx_id: t.providerTxId,
  status: t.status,
  booked_at: t.bookedAt,
  amount_minor: t.amountMinor,
  currency: t.currency,
  base_amount_minor: t.baseAmountMinor,
  merchant_name: t.merchantName.slice(0, 200) || 'Unknown',
  description: t.description.slice(0, 500),
  category_id: t.categoryId,
  category_source: t.categorySource,
  confidence: Math.round(t.confidence * 100) / 100,
  needs_review: t.needsReview,
  kind: t.kind,
  excluded: t.excluded,
  personal: t.personal,
  is_manual: t.isManual,
  transfer_pair_id: t.transferPairId,
  import_batch_id: t.importBatchId,
  created_at: t.createdAt,
})

export const toAccount = (r: Row): Account => ({
  id: r.id,
  connectionId: r.connection_id,
  bank: r.bank,
  name: r.name,
  type: r.account_type,
  currency: r.currency,
  balanceMinor: num(r.balance_minor),
  balanceUpdatedAt: r.balance_updated_at,
  mask: r.mask,
  includeInTotals: r.include_in_totals,
  lastSyncedAt: r.last_synced_at,
  ...withTracking(parseTracking(r.balance_tracking)),
})

const withTracking = (tracking: Account['tracking']) => (tracking ? { tracking } : {})

export const fromAccount = (a: Account, userId: string): Row => ({
  id: a.id,
  user_id: userId,
  connection_id: a.connectionId,
  bank: a.bank,
  name: a.name.slice(0, 80),
  account_type: a.type,
  currency: a.currency,
  balance_minor: a.balanceMinor,
  balance_updated_at: a.balanceUpdatedAt ?? null,
  mask: a.mask && /^[0-9]{2,4}$/.test(a.mask) ? a.mask : null,
  include_in_totals: a.includeInTotals,
  last_synced_at: a.lastSyncedAt,
  balance_tracking: a.tracking ?? null,
})

export const toConnection = (r: Row): BankConnection => ({
  id: r.id,
  bank: r.bank,
  provider: r.provider,
  status: r.status,
  consentExpiresAt: r.consent_expires_at,
  lastSyncedAt: r.last_synced_at,
  lastSyncError: r.last_sync_error,
  createdAt: r.created_at,
})

export const toCategory = (r: Row): Category => ({
  id: r.id,
  name: r.name,
  icon: r.icon,
  color: r.color,
  group: r.category_group,
  isDefault: r.is_default,
})

export const fromCategory = (c: Category, userId: string): Row => ({
  user_id: userId,
  id: c.id,
  name: c.name.slice(0, 40),
  icon: c.icon,
  color: c.color,
  category_group: c.group,
  is_default: c.isDefault,
})

export const toRule = (r: Row): MerchantRule => ({
  id: r.id,
  merchantKey: r.merchant_key,
  merchantLabel: r.merchant_label,
  categoryId: r.category_id,
  createdAt: r.created_at,
})

export const fromRule = (m: MerchantRule, userId: string): Row => ({
  id: m.id,
  user_id: userId,
  merchant_key: m.merchantKey.slice(0, 120),
  merchant_label: m.merchantLabel.slice(0, 200),
  category_id: m.categoryId,
  created_at: m.createdAt,
})

export const toBudget = (r: Row): Budget => ({
  id: r.id,
  categoryId: r.category_id,
  period: r.period,
  limitMinor: num(r.limit_minor),
  createdAt: r.created_at,
})

export const fromBudget = (b: Budget, userId: string): Row => ({
  id: b.id,
  user_id: userId,
  category_id: b.categoryId,
  period: b.period,
  limit_minor: b.limitMinor,
  created_at: b.createdAt,
})

export const toOverride = (r: Row): SubscriptionOverride => ({
  merchantKey: r.merchant_key,
  status: r.status,
  name: r.name ?? undefined,
  amountMinor: r.amount_minor === null || r.amount_minor === undefined ? undefined : num(r.amount_minor),
  frequency: r.frequency ?? undefined,
})

export const fromOverride = (o: SubscriptionOverride, userId: string): Row => ({
  user_id: userId,
  merchant_key: o.merchantKey.slice(0, 120),
  status: o.status,
  name: o.name?.slice(0, 80) ?? null,
  amount_minor: o.amountMinor ?? null,
  frequency: o.frequency ?? null,
})

export const toImportBatch = (r: Row): ImportBatch => ({
  id: r.id,
  accountId: r.account_id,
  source: r.source,
  fileName: r.file_name,
  rowCount: r.row_count,
  inserted: r.inserted,
  duplicates: r.duplicates,
  createdAt: r.created_at,
})

export const fromImportBatch = (b: ImportBatch, userId: string): Row => ({
  id: b.id,
  user_id: userId,
  account_id: b.accountId,
  source: b.source,
  file_name: b.fileName.slice(0, 255),
  row_count: b.rowCount,
  inserted: b.inserted,
  duplicates: b.duplicates,
  created_at: b.createdAt,
})

export const toSettings = (r: Row): UserSettings => ({
  theme: r.theme,
  baseCurrency: r.base_currency,
  weekStartsOn: r.week_starts_on,
  syncIntervalHours: r.sync_interval_hours,
  autoSync: r.auto_sync,
  aiEnabled: r.ai_enabled,
  aiShareMerchantNames: r.ai_share_merchant_names,
  aiAutoCategorise: r.ai_auto_categorise,
  budgetWarningPercent: r.budget_warning_percent,
  reviewThreshold: num(r.review_threshold),
})

export const fromSettings = (s: UserSettings, userId: string): Row => ({
  user_id: userId,
  theme: s.theme,
  base_currency: s.baseCurrency,
  week_starts_on: s.weekStartsOn,
  sync_interval_hours: s.syncIntervalHours,
  auto_sync: s.autoSync,
  ai_enabled: s.aiEnabled,
  ai_share_merchant_names: s.aiShareMerchantNames,
  ai_auto_categorise: s.aiAutoCategorise,
  budget_warning_percent: s.budgetWarningPercent,
  review_threshold: s.reviewThreshold,
})
