# Lara: personal finance tracker

A private, premium-quality personal finance app for Windows. The frontend is
built so the same code can later run as a website.

> **Current status: Phase 3 built (Open Banking connections).** It is tested
> against fake provider responses and a simulated backend. It hasn't yet been
> run against a real provider sandbox, because that needs your provider account
> ([docs/BANK-CONNECTIONS.md](docs/BANK-CONNECTIONS.md)).
>
> **Phase 2 status (cloud database, sign-in, statement import):**
> - **This computer only** (the default): the app starts blank, and what you add is kept on this PC.
> - **Live mode** stores your real data in your own private Supabase project.
>   You fill it by importing Monzo, Revolut or Santander statements.
>
> Live bank connections are not built yet (Phase 3), and the app never pretends otherwise.

---

## Running the app

### Prerequisites (already installed on this PC)
| Tool | Why | Check |
|---|---|---|
| Node.js 22+ | Builds and runs the frontend | `node -v` |
| Rust (stable, MSVC) | Builds the Windows desktop shell | `cargo --version` |
| Visual Studio 2022 Build Tools ("Desktop development with C++") | Linker Rust needs on Windows | — |
| Microsoft Edge WebView2 | The window that renders the app (built into Windows 11) | — |

### Commands
Run these from the project folder:

```powershell
npm install            # once, installs dependencies
npm run desktop        # run the Windows desktop app (hot reload)
npm run dev            # or: run it in your browser at http://localhost:1420
npm test               # run all tests (finance logic, importers, database security)
npm run db:bundle      # regenerate supabase/setup.sql after changing migrations
npm run functions:build  # bundle server/ into the Supabase Edge Functions
npm run bank:sandbox   # full bank connection test against a provider sandbox (needs .env.sandbox)
npm run keygen         # generate a TOKEN_ENCRYPTION_KEY
npm run typecheck      # check TypeScript types
npm run desktop:build  # build the Windows installer
```

`npm run desktop:build` puts its output in `src-tauri/target/release/`:
- `ledgerlight.exe`: the app itself
- `bundle/nsis/Lara_0.1.0_x64-setup.exe`: the installer
- `bundle/msi/Lara_0.1.0_x64_en-US.msi`: the MSI installer

The installers aren't code-signed yet, so Windows SmartScreen will warn you the
first time. Click "More info → Run anyway".

---

## Architecture

```
┌───────────────────────────── Shared frontend (React + TS) ─────────────────────────────┐
│  pages/  components/  ← UI only, talks to the store, never to storage/APIs directly     │
│  store/financeStore   ← single seam: this computer (app storage) or cloud (Supabase) │
│  domain/              ← pure finance logic: categorise, import, transfers, budgets,     │
│                         subscriptions, analytics, assistant tools (unit tested)        │
└──────────────┬──────────────────────────────────────────────────┬──────────────────────┘
               │                                                  │
     Tauri 2 desktop shell (Windows)                      Future: web app (Vercel)
     strict CSP, no extra permissions                     same frontend, same code
               │                                                  │
               └──────────────── Phase 2+ hosted backend ─────────┘
                    Supabase: Postgres + Auth + Row Level Security
                    Edge Functions: bank sync (scheduled), Claude proxy
                    Secrets & bank tokens live ONLY here (encrypted)
```

**Why it's built this way**
- **Tauri over Electron:** a much smaller install (a few MB rather than ~150 MB),
  a locked-down security model, and it uses Windows' own WebView2.
- **The domain layer is pure TypeScript.** The same functions will run in the
  browser, the desktop app, and the server's sync and AI functions. That means
  every figure comes from one tested implementation.
- **`HashRouter`** works the same inside the desktop app and on any web host.
- **Bank sync runs on the server.** It keeps going when your PC is off.

### Folder guide
```
src/
  domain/         types, categoriser, import pipeline, calculations, subscriptions, assistant
  data/           Supabase client, repository, row mappers, change detection, live session
  data/demo/      fictional sample data used only by automated tests (never shown in the app)
  store/          app state (financeStore) and transient UI state (uiStore)
  pages/          Dashboard, Transactions, Accounts, Analytics, Budgets, Subscriptions, Assistant, Settings
  components/     ui/ (shadcn), layout/, charts/, transactions/, common/
  lib/            money (integer pence), fx, csv export, statement import (csvImport)
server/           server-side bank integration (runs in Supabase Edge Functions)
  providers/      TrueLayer adapter behind a read-only provider interface
  sync.ts         connect / callback / sync / disconnect engine (uses src/domain pipeline)
  crypto.ts       AES-256-GCM token encryption
  handlers.ts     HTTP endpoints;  edge/  Deno entry points
supabase/
  functions/      bundled Edge Functions "bank" and "bank-callback" (generated)
  migrations/     database schema, RLS policies, triggers (source of truth)
  setup.sql       all migrations in one file to paste into Supabase (generated)
  tests/          Row Level Security tests run against real Postgres (PGlite)
src-tauri/        Windows desktop shell (Rust): window, CSP, icons, permissions
docs/SUPABASE.md  step-by-step cloud setup
docs/BANK-CONNECTIONS.md  connect banks through TrueLayer (sandbox first, then live)
docs/BANKING.md   Open Banking provider research and the Phase 3 plan
```

### Money and calculation rules
- All amounts are **integers in minor units** (pence/cents). Floating-point
  maths is never used for money.
- **Spending** = expenses − refunds. **Income** = only transactions classified
  as income.
- **Transfers between your own accounts** are detected automatically (opposite
  amounts, different accounts, within 3 days, FX-aware). They never count as
  income or spending.
- **Incoming payments aren't assumed to be income.** Refunds from shops are
  recognised as refunds. Unknown incoming payments are flagged for review.
- **De-duplication:** `(account_id, provider_transaction_id)` is unique.
  - A pending transaction becomes booked **in place**.
  - This works even when the bank issues a new id at settlement.
  - Re-syncing never creates duplicates. The unit tests prove all of this.
- **Your edits always win.** User-set categories, notes and flags are never
  overwritten by a sync.
- Timestamps are stored in UTC and shown in your local time zone.

### Automatic categorisation (works now)
Order of precedence:
1. Your merchant rules (confidence 100%)
2. Built-in UK merchant directory
3. Description keywords
4. Amount/direction patterns
5. Claude, for leftovers only (Phase 5)
6. "Other"

Anything under the review threshold (default 60%) is flagged **Needs review**.
When you correct a category and tick "Always use this category", the app saves
a merchant rule and applies it to that merchant's past and future transactions.

---

## Phase plan

| Phase | Scope | Status |
|---|---|---|
| 1 | Project setup, Tauri + React, full UI, all pages | ✅ Done (sample data removed 8 Dec 2026 — app starts blank) |
| 2 | Supabase schema + RLS, auth, persistence, statement import | ✅ Done (needs your Supabase project) |
| 3 | Open Banking adapters, connect/reauthorise/disconnect, sync | ✅ Built (needs provider account to run live) |
| 4 | Server-side scheduled sync, retries, recurring analysis on new data | Planned |
| 5 | Claude assistant (server-side tools) and monthly summaries | Planned |
| 6 | End-to-end testing, performance, security review, signed Windows build | Planned |

### What Phase 3 added
- **Provider adapter:** TrueLayer, behind one read-only
  interface. Built from TrueLayer's API reference, checked on 8 Dec 2026.
- **Server sync engine** (Supabase Edge Functions):
  - Single-use CSRF state.
  - Code exchange.
  - Tokens encrypted with AES-256-GCM and bound to their connection. They're
    stored in a table the app can't read.
- **Accounts and history:**
  - Accounts are matched to the ones you created for statement imports.
  - Up to 24 months of history on first sync, with a 10-day overlap after that.
  - Pending payments become completed without creating a duplicate, and
    transactions you already imported from statements are adopted instead of
    duplicated.
  - Transfers between your banks are detected.
- **Errors:** expired or revoked consent shows **Reconnect**. Outages and
  rate limits are retried with backoff. Every sync is recorded.
- **In the app:**
  - Connect opens the bank's consent page in your browser.
  - Reconnect and disconnect revoke access at the provider.
  - Sandbox connections are labelled as test data everywhere.

### What Phase 2 added
- **Database:** 13 tables with composite foreign keys, check constraints,
  indexes and owner-only Row Level Security. Bank tokens go in a table the app
  can never read. A trigger creates your categories and settings when you sign
  up. There's also a one-call "delete all my data" function.
- **Sign-in:** email + password via Supabase Auth.
  - A sign-in screen appears whenever you're in live mode.
  - The app refuses the secret/service-role key if it's pasted in by mistake.
- **Automatic saving:** every change is detected and written to Supabase in
  order. If a save fails you're told, and the app reloads from the server.
  - Real data is never written to this computer's local storage.
- **Statement import:**
  - Supports Monzo CSV, Revolut CSV (pending, declined and fees handled),
    Santander's .txt download, and any CSV via column mapping.
  - You see a preview before anything is saved.
  - Duplicates are skipped and the closing balance is picked up.
  - Monzo's own category is used as a fallback hint.
  - Every import can be undone.
- **Manual accounts:** add, edit (including the balance) and delete accounts
  that aren't bank-connected.

### What already works from Phase 1
- Dashboard: balances, income/spending, net cash flow, "left until payday",
  account cards, interactive spending chart (7D–12M), category donut, recent
  transactions, budgets and upcoming payments
- Transactions: search, filters (bank/account/category/date/type/review),
  sorting, grouping by day, a detail panel, category correction with merchant
  learning, notes, exclude/personal flags, manual transactions, CSV export
- Accounts: connection status, consent expiry, sync, reconnect,
  disconnect (keep or delete data), include-in-totals
- Analytics: date ranges, income vs spending, net cash flow, category/merchant
  breakdown with period change, weekly trend, biggest purchases, monthly
  comparison table, yearly totals
- Budgets: monthly/weekly, progress, warnings, daily allowance, 6-period
  history, create/edit/delete with validation
- Subscriptions: automatic recurring detection, monthly/annual cost, estimated
  next payment, confirm/edit/dismiss/restore, a 30-day timeline
- AI Assistant: chat with suggested questions. In Phase 1 it answers
  **offline** from your data using deterministic calculations, explains how it
  worked each figure out, and states caveats. It also shows an automatic
  monthly summary.
- Settings: theme (dark/light/system), regional, budgets/review thresholds,
  banks, sync, categories (rename/recolour/icons/add/delete), merchant rules,
  AI privacy, export (CSV/JSON), delete all data, security status

---

## Environment variables
**None are required.** The Supabase URL and publishable key can be entered in
Settings → Account & cloud instead. Every variable later phases will use is documented in
[`.env.example`](.env.example). Rules:
- Only `VITE_*` variables reach the app. They must be public values, such as
  the Supabase URL and anon key.
- Secrets live only on the server: the Supabase service-role key, the token
  encryption key, bank provider credentials and the Anthropic API key.

## Accounts you'll need later
| Service | When | What you'll do | Cost |
|---|---|---|---|
| **Supabase** | Phase 2 (now) | Follow [docs/SUPABASE.md](docs/SUPABASE.md) | Free tier is enough |
| **Bank provider** | Phase 3 | See [docs/BANKING.md](docs/BANKING.md). TrueLayer (sandbox now; live needs TrueLayer's approval) | Sandbox free; live is commercial |
| **Anthropic** | Phase 5 | Create an API key at console.anthropic.com and add billing credit | Pay per use (pennies per question) |
| **Vercel** (optional) | Web version | Connect the repo | Free tier |

## Security
- **Read-only.** The app contains no payment or transfer code at all.
- **No banking passwords.** You consent inside your bank's own app.
- **Locked-down desktop window.**
  - Strict Content Security Policy.
  - No filesystem, shell or HTTP permissions granted to the WebView.
- **No analytics or trackers.** The only network connection is to your own
  Supabase project, in live mode.
- **Row Level Security on every table.** Automated tests act as two users and
  try to read, edit, forge and cross-link each other's data. All attempts are
  blocked.
- **CSV export guards against formula injection** when you open the file in a
  spreadsheet app.
- **"This computer only" mode** keeps your data in the app's storage in your
  Windows profile. It's protected by your Windows login but not encrypted by
  the app and not backed up. Switching to the cloud moves it into your
  Supabase account automatically.

## Automatic backup

Every commit on `main` is pushed to the private GitHub repository by `scripts/git-hooks/post-commit`. Before each push, `pre-push` stops the upload if it finds a `.env` file or something that looks like a real key. After cloning the project onto a new computer, turn this on with:

```
git config core.hooksPath scripts/git-hooks
```
