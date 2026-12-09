import type { CategorySource, MerchantRule, TransactionKind } from './types'
import { FALLBACK_CATEGORY_ID, TRANSFER_CATEGORY_ID } from './categories'

/**
 * Rule-based transaction categoriser.
 *
 * Order of precedence (highest first):
 *   1. The user's own merchant rules (learned when you correct a category)  → confidence 1.00
 *   2. Built-in merchant directory                                          → 0.92–0.96
 *   3. Keywords in the description                                          → 0.70–0.80
 *   4. Amount / direction patterns                                          → 0.50–0.60
 *   5. Claude AI (Phase 5, only for leftovers, merchant name + amount only)
 *   6. Fallback "Other"                                                      → 0.20 (flagged for review)
 */

const NOISE = /\b(ltd|limited|plc|llc|inc|uk|gb|gbr|london|www|store|stores|online|retail|payment|pymt|card|contactless|pos|visa|debit|purchase)\b/g

/** Normalise a merchant name into a stable key used for rules and subscription grouping. */
export function merchantKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(paypal|sq|sumup|zettle|izettle|crv|sp|tst)\s*\*\s*/i, '')
    .replace(/[’'`]/g, '')
    .replace(/\.(co\.uk|com|uk|net)\b/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(NOISE, ' ')
    .replace(/\b\d{2,}\b/g, ' ') // store numbers / references
    .replace(/\s+/g, ' ')
    .trim()
}

interface MerchantEntry {
  match: RegExp
  categoryId: string
  confidence?: number
}

/** Built-in UK-centric merchant directory. Matches against the normalised merchant key. */
const MERCHANTS: MerchantEntry[] = [
  // Groceries
  { match: /\b(tesco|sainsburys|asda|morrisons|aldi|lidl|waitrose|co op|coop|iceland|ocado|m s food|marks spencer food|farmfoods|spar|budgens|carrefour|pingo doce|monoprix|mercadona|rewe|edeka)\b/, categoryId: 'groceries' },
  // Takeaways (before eating out — "uber eats" must not match "uber")
  { match: /\b(uber eats|deliveroo|just eat|justeat|dominos|papa johns|hungryhouse|grubhub)\b/, categoryId: 'takeaways' },
  // Eating out
  { match: /\b(mcdonalds|nandos|pret|pret a manger|greggs|costa|starbucks|caffe nero|wagamama|pizza express|wetherspoon|jd wetherspoon|five guys|kfc|burger king|leon|itsu|subway|honest burgers|dishoom|franco manca|tortilla|wasabi)\b/, categoryId: 'eating_out' },
  // Subscriptions & digital services
  { match: /\b(spotify|netflix|disney plus|disneyplus|amazon prime|prime video|apple com bill|icloud|youtube premium|google one|now tv|nowtv|audible|chatgpt|openai|anthropic|claude ai|dropbox|microsoft 365|adobe|patreon|duolingo)\b/, categoryId: 'subscriptions' },
  // Gaming
  { match: /\b(steam|steampowered|playstation|psn|xbox|nintendo|epic games|ea games|riot games|blizzard|humble bundle|gog)\b/, categoryId: 'gaming' },
  // Fuel
  { match: /\b(shell|bp|esso|texaco|gulf|jet petrol|murco|tesco petrol|sainsburys petrol|asda petrol)\b/, categoryId: 'fuel' },
  // Transport
  { match: /\b(uber|tfl|transport for london|trainline|lner|gwr|avanti|southern railway|national rail|bolt|addison lee|stagecoach|first bus|arriva|lime|santander cycles|ringgo|justpark|paybyphone|dart charge)\b/, categoryId: 'transport' },
  // Travel
  { match: /\b(ryanair|easyjet|british airways|jet2|wizz|booking|airbnb|expedia|hotels|premier inn|travelodge|eurostar|skyscanner|trip com|lastminute)\b/, categoryId: 'travel' },
  // Shopping
  { match: /\b(amazon|amzn|asos|argos|john lewis|currys|ikea|zara|h m|primark|next|uniqlo|boohoo|ebay|etsy|apple store|very|jd sports|tk maxx|selfridges|vinted)\b/, categoryId: 'shopping' },
  // Entertainment
  { match: /\b(odeon|cineworld|vue|everyman|ticketmaster|see tickets|eventbrite|dice|picturehouse|bowling|national trust|merlin)\b/, categoryId: 'entertainment' },
  // Health
  { match: /\b(boots|superdrug|lloyds pharmacy|specsavers|vision express|bupa|nhs|puregym|the gym|david lloyd|nuffield|holland barrett|dentist|pharmacy)\b/, categoryId: 'health' },
  // Education
  { match: /\b(udemy|coursera|skillshare|pluralsight|masterclass|student loans|university|college|waterstones)\b/, categoryId: 'education' },
  // Bills & utilities
  { match: /\b(octopus energy|british gas|edf|eon|e on|ovo|scottish power|thames water|severn trent|anglian water|council tax|council|tv licence|tv licensing|ee|vodafone|o2|three|giffgaff|bt|virgin media|sky|plusnet|hyperoptic|community fibre|aviva|admiral|direct line)\b/, categoryId: 'bills' },
]

interface KeywordEntry {
  match: RegExp
  categoryId: string
  confidence: number
}

const KEYWORDS: KeywordEntry[] = [
  { match: /\b(rent|landlord|letting|lettings|estate agent)\b/i, categoryId: 'rent', confidence: 0.8 },
  { match: /\b(salary|payroll|wages|pay ?slip|bacs credit .*ltd)\b/i, categoryId: 'salary', confidence: 0.85 },
  { match: /\b(council tax|electric|energy|gas|water|broadband|mobile|insurance|tv licen[cs]e)\b/i, categoryId: 'bills', confidence: 0.75 },
  { match: /\b(restaurant|cafe|coffee|bistro|kitchen|grill|bar|pub|tavern)\b/i, categoryId: 'eating_out', confidence: 0.7 },
  { match: /\b(pizza|kebab|chinese|indian|takeaway|sushi)\b/i, categoryId: 'takeaways', confidence: 0.65 },
  { match: /\b(petrol|fuel|filling station|service station)\b/i, categoryId: 'fuel', confidence: 0.75 },
  { match: /\b(taxi|cab|parking|train|rail|bus|tube|toll)\b/i, categoryId: 'transport', confidence: 0.7 },
  { match: /\b(hotel|hostel|airline|airways|flight|airport)\b/i, categoryId: 'travel', confidence: 0.7 },
  { match: /\b(cinema|theatre|concert|museum|gallery|tickets?)\b/i, categoryId: 'entertainment', confidence: 0.65 },
  { match: /\b(pharmacy|chemist|doctor|clinic|dental|optician|gym|fitness)\b/i, categoryId: 'health', confidence: 0.7 },
  { match: /\b(subscription|membership|monthly plan)\b/i, categoryId: 'subscriptions', confidence: 0.65 },
  { match: /\b(supermarket|grocer|butcher|bakery|market)\b/i, categoryId: 'groceries', confidence: 0.65 },
]

const TRANSFER_TEXT = /\b(transfer|trf|tfr|top ?up|topup|to pot|from pot|pot transfer|savings|saving challenge|save the change|spare change|round ?ups?|own account|faster payment to self|sent from (monzo|revolut|santander|starling|nat ?west|lloyds|hsbc|nationwide|barclays|chase)|(?:payment|transfer|trf|tfr) (?:to|from) (?:monzo|revolut|santander|starling|nat ?west|lloyds|hsbc|nationwide|barclays|chase)|exchanged (?:to|from))\b/i
const REFUND_TEXT = /\b(refund|reversal|reversed|chargeback|returned|return credit|cashback)\b/i
const INCOME_TEXT = /\b(salary|payroll|wages|dividend|interest|hmrc|tax rebate|bonus|invoice)\b/i

export interface CategorisationInput {
  merchantName: string
  description: string
  amountMinor: number
}

export interface CategorisationResult {
  categoryId: string
  source: CategorySource
  confidence: number
  kind: TransactionKind
}

export function inferKind(input: CategorisationInput, knownSpendingMerchant: boolean): { kind: TransactionKind; confidence: number } {
  const text = `${input.merchantName} ${input.description}`
  if (TRANSFER_TEXT.test(text)) return { kind: 'transfer', confidence: 0.75 }
  if (input.amountMinor < 0) return { kind: 'expense', confidence: 0.95 }
  if (REFUND_TEXT.test(text)) return { kind: 'refund', confidence: 0.9 }
  // Money coming *from* a shop is almost always a refund, not income.
  if (knownSpendingMerchant) return { kind: 'refund', confidence: 0.75 }
  if (INCOME_TEXT.test(text)) return { kind: 'income', confidence: 0.85 }
  // Unknown incoming payment: treat as income for now but with low confidence → review.
  return { kind: 'income', confidence: 0.45 }
}

export function categorise(input: CategorisationInput, rules: MerchantRule[]): CategorisationResult {
  const key = merchantKey(input.merchantName)
  const text = `${input.merchantName} ${input.description}`

  // 1. User rules — exact key match, then prefix match ("tesco express" → rule for "tesco").
  const rule =
    rules.find((r) => r.merchantKey === key) ??
    rules.find((r) => r.merchantKey.length >= 3 && (key.startsWith(r.merchantKey + ' ') || key === r.merchantKey))
  // 2. Built-in directory
  const builtin = MERCHANTS.find((m) => m.match.test(key))

  const { kind, confidence: kindConfidence } = inferKind(input, !!builtin && builtin.categoryId !== 'bills')

  if (kind === 'transfer') {
    return { categoryId: TRANSFER_CATEGORY_ID, source: 'keyword', confidence: kindConfidence, kind }
  }

  if (rule) return { categoryId: rule.categoryId, source: 'merchant_rule', confidence: 1, kind }

  if (kind === 'income') {
    const kw = KEYWORDS.find((k) => k.categoryId === 'salary' && k.match.test(text))
    if (kw) return { categoryId: 'salary', source: 'keyword', confidence: kw.confidence, kind }
    return { categoryId: 'other_income', source: 'pattern', confidence: kindConfidence, kind }
  }

  if (builtin) {
    return { categoryId: builtin.categoryId, source: 'builtin_merchant', confidence: builtin.confidence ?? 0.94, kind }
  }

  // 3. Description keywords
  const kw = KEYWORDS.find((k) => k.categoryId !== 'salary' && k.match.test(text))
  if (kw) return { categoryId: kw.categoryId, source: 'keyword', confidence: kw.confidence, kind }

  // 4. Simple amount patterns: small round amounts at unknown merchants are often cash/eating out — too weak to trust.
  return { categoryId: FALLBACK_CATEGORY_ID, source: 'fallback', confidence: 0.2, kind }
}
