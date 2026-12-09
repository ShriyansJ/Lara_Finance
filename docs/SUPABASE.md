# Setting up your private cloud database (Supabase)

This takes about 10 minutes. You'll need an email address. The free plan is
plenty for personal use.

**What Supabase does for Lara:**
- Stores your real accounts and transactions in a PostgreSQL database that only
  you can sign in to.
- Will host the scheduled bank sync (Phase 4) and the AI assistant's server
  functions (Phase 5).

---

## 1. Create the project
1. Go to **https://supabase.com** and click **Start your project**. Sign up with
   GitHub or with your email.
2. Click **New project**.
   - **Name:** `ledgerlight`.
   - **Database password:** click **Generate a password** and save it in your
     password manager. Lara doesn't need it, but you might later.
   - **Region:** **West EU (London)**, so your data stays in the UK.
   - **Plan:** Free.
3. Click **Create new project** and wait about a minute for it to finish setting up.

## 2. Create the database tables
1. In the left sidebar, open **SQL Editor** (the `>_` icon) and click **New query**.
2. Open the file `supabase/setup.sql` from this project in Notepad. Select
   everything (Ctrl+A), copy it, and paste it into the editor.
3. Click **Run**. You should see **"Success. No rows returned."**
   - Errors that say *"already exists"* mean it was already run. That's fine.

This creates:
- the 13 tables
- the security rules (Row Level Security), so each user can only see their own rows
- the default categories, created automatically for every new user

## 3. Recommended sign-in settings
Open **Authentication → Sign In / Providers → Email**:
- **Confirm email:** on is safest. You'll click a link in your inbox once after
  creating your account. The link opens a page that may fail to load. That's
  OK, because your email is confirmed by then. If you'd rather skip this step,
  turn it off.
- **Minimum password length:** set it to **10**.

## 4. Connect Lara
1. In Supabase, open **Project Settings → API Keys** and copy the
   **Publishable key** (`sb_publishable_…`). On older projects it's the
   **anon public** key.
   ⚠️ **Never** copy the **secret** or **service_role** key into the app. The
   app refuses it anyway.
2. Open **Project Settings → Data API** (or **API**) and copy the
   **Project URL**. It looks like `https://abcdefghijkl.supabase.co`.
3. In Lara, go to **Settings → Account & cloud**, paste both values,
   and click **Save & test connection**. It should say *"Connected — the
   database is set up correctly."*
4. Click **Use my real data**, then **Create account** with your email and a
   strong password (at least 10 characters).

Your publishable key and URL are stored only on this computer. They're
designed to be public: the database's security rules protect your data, not
the key.

## 5. Lock the door behind you (important for a personal app)
Once your own account exists, stop anyone else from signing up to your project:
**Authentication → Sign In / Providers → turn off "Allow new users to sign up"**.

## 6. Add your data
- **Accounts → Import statement:**
  - **Monzo:** in the app, open your account → *Bank statements* → *Export*
    → CSV.
  - **Revolut:** open the account → *⋯* → *Statement* → *Excel/CSV*.
  - **Santander:** in online banking, *Download transactions* → *Text file
    (.txt)*.
- Or **Accounts → Add account** to track something by hand.

---

## Troubleshooting
| Message | Fix |
|---|---|
| "The database tables are missing" | Step 2 hasn't been run on this project. |
| "Can't reach Supabase" | Check the Project URL and your internet. Free projects pause after a week unused; open the Supabase dashboard and click **Restore**. |
| "Please confirm your email address first" | Click the link in the confirmation email (step 3), then sign in. |
| "Email or password is incorrect" | Reset it in Supabase → Authentication → Users → ⋯ → Send password recovery. |
| "Couldn't save your last change" | The app reloads your data automatically. If it keeps happening, check that the project isn't paused. |

## What's stored where
| Data | Where |
|---|---|
| Accounts, transactions, notes, categories, rules, budgets, subscriptions, settings | Your Supabase database, protected by Row Level Security |
| Your sign-in session and the project URL/publishable key | This computer (app storage) |
| Real transactions | **Never** cached on this computer |
| Bank tokens (Phase 3) | A server-only, encrypted table the app itself can't read |

## For developers: changing the schema
- Add new SQL files in `supabase/migrations/`. Never edit a migration that has
  already been applied.
- Run `npm run db:bundle` to regenerate `supabase/setup.sql`.
- `npm test` runs the Row Level Security tests against a real Postgres engine
  (PGlite), with no Docker needed.
