# Bank connections: research notes

**Status (8 December 2026):** Phase 3 is built. **Decision: TrueLayer is the
only bank provider.** The Enable Banking adapter was removed at your request.
The notes about it below are kept for reference only. The TrueLayer adapter
follows the API reference, checked again on 8 Dec 2026; the technical notes are
at the bottom. Setup steps are in [BANK-CONNECTIONS.md](BANK-CONNECTIONS.md).

> **What this means for real accounts:** the TrueLayer sandbox works straight
> away, but it only has a test bank. Connecting your real Monzo, Revolut and
> Santander needs TrueLayer to switch your client to **live**. TrueLayer decides
> that case by case, and it isn't self-serve for individuals (see below). Until
> then, statement import is the way to get real data in.

## Summary

| Route | Monzo | Revolut | Santander UK | Who can use it | Cost |
|---|---|---|---|---|---|
| **Enable Banking** (restricted production) | check coverage list | check coverage list | check coverage list | Private individuals, personal use, **only accounts you link yourself** | Free under their terms |
| **TrueLayer Data API** | ✅ (UK coverage) | ✅ | ✅ | Businesses that TrueLayer approves for production. The sandbox is self-serve | Sandbox free; production is commercial |
| **Monzo developer API** | ✅ own account only | ✗ | ✗ | Your own account, plus a small set of users you allow | Free |
| **Revolut Open Banking API** | ✗ | Regulated providers only | ✗ | Not available to individuals | n/a |
| **CSV statement import** | ✅ | ✅ | ✅ | Anyone | Free |

## Findings

### TrueLayer (the preferred provider in the brief)
- **Sandbox:** self-serve and free. It's good for building and testing the adapter.
- **Production:** you need TrueLayer to approve your organisation and use case.
  Their Help Centre says that building in sandbox gives *no entitlement* to
  production access. Production pricing is commercial and based on usage. I found
  no personal-use tier. **Assume a private individual will not get production
  access unless TrueLayer confirms otherwise.** Phase 3 action: email TrueLayer
  sales and ask.
- **Consent (UK):** connections don't expire, but **you have to reconfirm consent
  at least every 90 days**. Access tokens last about 1 hour. Refresh tokens
  (`offline_access`) last 90 days. TrueLayer doesn't host a reconfirmation
  screen, so the app has to build its own. The Accounts page already has a
  "Reconnect" flow and shows when consent expires.
- **Pending transactions:** separate endpoint. A card payment can get a *new* id
  when it settles. The import pipeline already handles this: it matches by
  account, merchant, amount within 20%, and date within 7 days.

### Enable Banking (not used — removed 8 Dec 2026)
- Their Terms of Service say API use is **free**. Production use is limited to
  *linked accounts*, "solely for evaluation purposes or for the personal use of
  private individuals". This fits a personal app exactly.
- You link your own accounts in their Control Panel. The app then runs in
  "restricted mode" and can only read those accounts.
- **Still unknown:** whether Monzo, Revolut and Santander UK are all on their
  live UK bank list. Phase 3 action: check the bank list in their Control Panel.

### Monzo developer API
- Meant for your own account (plus a few allow-listed users).
- Full transaction history is available only **in the first 5 minutes after you
  authorise**. After that, only the **last 90 days**. You have to authorise again
  every 90 days.
- Useful as a direct, free fallback for Monzo.

### Revolut and Santander
- Their Open Banking APIs are for FCA-regulated providers only. Individuals have
  to go through an aggregator (Enable Banking or TrueLayer) or use CSV export.

### GoCardless Bank Account Data (formerly Nordigen)
- It used to be the popular free personal option. Their announcement page now
  points prospective customers to sales, which suggests the product is no longer
  self-serve for new sign-ups. **Not relied on.**

## Limits that apply to every provider
- **UK sync frequency:** a provider can refresh an account at most **4 times a
  day** when you're not using the app ("unattended"). The scheduled sync defaults
  to every 6 hours for this reason.
- **History on first connection:** usually up to 12–24 months, depending on the
  bank. Later syncs fetch a rolling window, e.g. the last 10 days, so pending
  transactions get updated.
- **Read-only:** we only ask for account information permissions (AIS). We never
  ask for payment initiation (PIS).

## Plan for Phase 3
1. Build a `BankProvider` adapter interface: `createAuthLink`, `exchangeCode`,
   `listAccounts`, `getBalances`, `getTransactions(since)`, `refreshConsent`
   and `revoke`.
2. Write the TrueLayer **sandbox** adapter first, so the full flow can be built
   and tested with sandbox banks.
3. ~~Write the Enable Banking adapter.~~ It was built, then removed when TrueLayer became the only provider.
4. Build CSV import (Phase 2) as the fallback for any bank that has no API route.
5. Tokens live only on the server, encrypted with AES-256-GCM. The desktop app
   never sees them.

## API details confirmed while building (8 Dec 2026)
- **TrueLayer v1:**
  - Expired consent is HTTP **400 `invalid_grant`**; revoked consent is
    **403 `access_denied`**.
  - `transaction_id` "may change between requests", so we key on
    `normalised_provider_transaction_id`.
  - Pending transactions come from a separate `/transactions/pending`
    endpoint.
  - `/data/v1/me` returns `consent_expires_at`.
  - To revoke, call `DELETE {auth}/api/delete`.
  - Timestamps can lack a time zone.
  - TrueLayer recommends **Data API v3** for new integrations. v3 is UK-only,
    uses client-credentials and a `Connection-Id` header, and its docs are
    still partly drafts. The adapter interface means moving to v3 only touches
    `server/providers/truelayer.ts`.
  - Bank list: `GET {auth}/api/providers?clientId=…&scopes=…&country=uk`
    returns `provider_id` and `display_name` for each bank. Adding
    `provider_id` to the auth link skips TrueLayer's bank picker. Lara
    looks the id up from this list, so it's never hard-coded; `npm run bank:list`
    shows the result.
  - Not confirmed by the docs, so verify in sandbox: the auth-dialog host for
    sandbox (we use `auth.truelayer-sandbox.com`) and whether refresh tokens
    rotate (we handle both).
- **Enable Banking** (historical; the adapter has been removed):
  - Authentication is an RS256 JWT (`kid` = app id, `aud`
    `api.enablebanking.com`, lasting at most 24 hours).
  - Account `uid`s change on re-authorisation, so we key accounts on
    `identification_hash`.
  - `entry_reference` isn't globally unique and can be missing, so it's
    combined with the account, with a content fingerprint as fallback.
  - The sign comes from `credit_debit_indicator`.
  - Keep paginating until `continuation_key` is null.
  - Consent is usually up to 180 days, capped per bank by
    `maximum_consent_validity`.
  - PSU headers must be all-or-nothing.
  - Still unconfirmed: UK coverage of our 3 banks (needs an authenticated
    `GET /aspsps`).

## Sources
- TrueLayer: [Trialing / going live](https://support.truelayer.com/hc/en-us/sections/28215847270929-Trialing-Going-Live) · [Data API basics](https://docs.truelayer.com/docs/data-api-basics) · [Connections](https://docs.truelayer.com/docs/connections) · [UX for reconfirmation of consent](https://docs.truelayer.com/docs/ux-for-reconfirmation-of-consent) · [90-day rule changes](https://truelayer.com/blog/explaining-changes-to-the-90-day-rule-for-open-banking-access)
- Enable Banking: [Terms of Service](https://enablebanking.com/terms) · [Linking own accounts (restricted mode)](https://enablebanking.com/docs/api/linked-accounts/) · [FAQ](https://enablebanking.com/docs/faq)
- Monzo: [Developer docs](https://docs.monzo.com/) · [SCA changes for developer apps](https://community.monzo.com/t/strong-customer-authentication-upcoming-changes-to-developer-apps/78763) · [Monzo Open Banking](https://docs.monzo.com/open-banking)
- GoCardless: [Bank Account Data announcement](https://gocardless.com/bank-account-data/announcement)
- Background: [Free & indie Open Banking APIs](https://www.openbankingtracker.com/guides/free-open-banking-apis)
