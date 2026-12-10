# Connecting your banks (Open Banking)

Lara reads your bank data through a regulated Open Banking provider. It
is **read-only**: there is no code anywhere that can move money.

```
 Lara app ──(your login)──▶ Supabase Edge Function "bank" ──▶ Provider API ──▶ Monzo / Revolut / Santander
        ▲                                   │ tokens encrypted (AES-256-GCM),
        └──── reads your data ◀── database ◀┘ never sent to the app
 Your browser ──(approve at the bank)──▶ Edge Function "bank-callback"
```

Lara uses **TrueLayer**. There are two stages:

| | Sandbox (start here) | Live (your real accounts) |
|---|---|---|
| What you connect | TrueLayer's **Mock Bank**: fake accounts for testing | Your real Monzo, Revolut and Santander |
| Sign-up | Self-serve and free at console.truelayer.com | TrueLayer must approve your client for live. This isn't self-serve, and production pricing is commercial |
| Consent | 90 days, then reconnect | 90 days, then reconnect |

Before any of this: finish [SUPABASE.md](SUPABASE.md) (project + `setup.sql`).
If your project already exists, **also run** any migrations you haven't run yet
from `supabase/migrations/` in the SQL Editor, in date order. The newest is
`20261211090000_truelayer_only.sql`. If you're setting up a new project, just
run the whole regenerated `supabase/setup.sql` instead.

---

## A. TrueLayer sandbox (safe testing with a test bank)
1. Sign up at **https://console.truelayer.com** and open the **Sandbox**
   environment.
2. Copy the **client_id** (it starts with `sandbox-`) and the **client_secret**.
   - The secret is shown only once. Keep it somewhere safe.
3. Under **Allowed redirect URIs**, add both of these:
   - `https://<your-project-ref>.supabase.co/functions/v1/bank-callback`
   - `http://localhost:3000/callback` (for the local test script)
4. Put the values in `.env.sandbox` in the project folder. This file is never
   committed and never bundled into the app:
   ```
   TRUELAYER_CLIENT_ID=sandbox-...
   TRUELAYER_CLIENT_SECRET=...
   TRUELAYER_ENV=sandbox
   ```
5. Set the server secrets (section C) with `TRUELAYER_ENV=sandbox`.
6. In Lara, choose **Connect a bank**, pick any bank, then choose
   **Mock Bank** and log in with `john` / `doe`.
   - Accounts connected this way are labelled **"sandbox test data"**
     everywhere in the app.

### Try the sandbox without Supabase
```powershell
npm run bank:sandbox      # uses .env.sandbox from step A4
```
This opens your browser at the Mock Bank and runs the real sync engine. It then
prints the accounts, balances, transaction counts and categories, and runs a
second sync to show nothing gets duplicated.

## B. Going live (your real accounts)
1. In the TrueLayer Console, request **live** access for your client (or contact
   TrueLayer sales). Explain the use case: a private, read-only personal
   finance app for your own accounts. **TrueLayer decides whether to approve
   this.** Building in sandbox doesn't guarantee live access.
2. Once approved, copy the **live** client_id and client_secret. Add the same
   redirect URI (`…/functions/v1/bank-callback`) under the live environment.
3. Check which banks your live client can connect:
   ```
   # .env.sandbox
   TRUELAYER_CLIENT_ID=<live client id>
   TRUELAYER_CLIENT_SECRET=<live secret>
   TRUELAYER_ENV=live
   ```
   Then run `npm run bank:list`. It's read-only, and it shows whether Monzo,
   Revolut and Santander are available and which TrueLayer id each one uses.
4. Update the server secrets (section C) with the live values and
   `TRUELAYER_ENV=live`.
5. In Lara, go to **Accounts → Connect a bank**. Picking Monzo takes
   you straight to Monzo's own login or app. You approve read-only access there,
   and Lara never sees your banking password.

## C. Deploy the server functions (once)
In PowerShell, from the project folder:
```powershell
npx supabase login                                   # opens your browser
npx supabase link --project-ref <your-project-ref>   # the ref is in your project URL
npm run functions:build                              # bundles server/ into supabase/functions/
npx supabase functions deploy bank bank-callback

# Secrets (server only; never put these in the app or .env)
npm run keygen                                       # prints a random 32-byte key; copy it
npx supabase secrets set TOKEN_ENCRYPTION_KEY=<paste key>

# TrueLayer (use TRUELAYER_ENV=live and the live id/secret once approved)
npx supabase secrets set TRUELAYER_ENV=sandbox TRUELAYER_CLIENT_ID=<id> TRUELAYER_CLIENT_SECRET=<secret>
```
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions
automatically.

⚠️ **Keep `TOKEN_ENCRYPTION_KEY` safe.** If it changes, stored connections can't
be decrypted and you'll need to reconnect them. If it leaks, change it and
reconnect your banks.

---

## How syncing behaves
- **First sync:** up to 24 months of history (banks often allow less after the
  first few minutes or hours).
- **Later syncs:** fetch from 10 days before the last sync, so pending
  transactions get updated.
- **Duplicates:** never created.
  - Transactions are matched on the provider's stable id.
  - A pending payment that settles under a new id is updated in place.
  - Transactions you previously imported from statements are **adopted**
    rather than duplicated, and your notes are kept.
- **Your existing accounts:** an account you created for statement imports
  (same bank and currency) is linked to the connection automatically.
- **Pressing Sync:** counts as "you're present", so the bank's 4-per-day limit
  on background refreshes doesn't apply.
- **Errors:**
  - Expired or revoked consent: the account shows **Reconnect**.
  - Outages and rate limits: marked as errors and retried later.
  - Every sync is recorded in the `sync_runs` table.
- **Disconnect:** revokes access at the provider and deletes the stored tokens.
  You choose whether to keep or delete the history.
- **Background sync:** a timer in the database (`lara-background-sync`, every
  30 minutes) calls the `background-sync` function, which refreshes each bank
  when the interval chosen in Settings → Sync has passed. A bank that fails is
  left alone for 2 hours. `lara-daily-spend` does the same for the midnight
  spending message. Both are protected by `CRON_SECRET`.
  - Set up, or repair, with `SUPABASE_ACCESS_TOKEN=… npm run background:setup`
    (safe to re-run), then `npm run web:deploy`.
  - Keep the `VAPID_*` keys in `.env.sandbox`: new ones switch off
    notifications on every phone.

## Troubleshooting
| Message | Fix |
|---|---|
| "Bank connections are not set up on your server yet" | Do section C, deploy the functions and set the secrets. |
| Connect opens TrueLayer's bank list instead of your bank | Your live client doesn't list that bank (run `npm run bank:list`). Pick it there if it's listed, or use statement import. |
| Callback page says "This link has expired or was already used" | Links are single-use and last 15 minutes. Start again from the app. |
| "Your bank consent has expired" | Click **Reconnect** on the account. |
| TrueLayer "invalid redirect_uri" | The redirect URL in the provider console must match exactly (sections A3 and B2). |
