/**
 * Database schema & Row Level Security tests.
 *
 * Runs the real migration inside PGlite (PostgreSQL compiled to WebAssembly),
 * with a minimal stand-in for Supabase's `auth` schema, then acts as two
 * different signed-in users to prove they can never see or touch each other's data.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { PGlite } from '@electric-sql/pglite'

const MIGRATIONS = join(__dirname, '..', 'migrations')
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

let db: PGlite

/** Supabase provides these; we recreate just enough of them for the tests. */
const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create role service_role nologin bypassrls;
  grant usage on schema auth to anon, authenticated, service_role;
  -- Like newer Supabase projects: nothing is granted automatically, so the
  -- migrations must grant every permission they rely on.
  alter default privileges in schema public revoke execute on functions from public;
`

async function as(user: string | null, sql: string, params: unknown[] = []) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${user ?? ''}', false);`)
  await db.exec(user ? 'set role authenticated' : 'set role anon')
  try {
    return await db.query<Record<string, unknown>>(sql, params)
  } finally {
    await db.exec('reset role')
  }
}

async function asServer(sql: string, params: unknown[] = []) {
  await db.exec('reset role; set role service_role')
  try {
    return await db.query<Record<string, unknown>>(sql, params)
  } finally {
    await db.exec('reset role')
  }
}

async function asAdmin(sql: string) {
  await db.exec('reset role')
  return db.exec(sql)
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(SUPABASE_STUB)
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
  }
  await asAdmin(`insert into auth.users (id, email) values ('${A}', 'a@example.com'), ('${B}', 'b@example.com')`)
}, 60_000)

async function seedAccount(user: string) {
  const acc = await as(user, `insert into public.bank_accounts (user_id, bank, name, currency) values ($1, 'monzo', 'Current', 'GBP') returning id`, [user])
  return acc.rows[0].id as string
}

async function seedTx(user: string, accountId: string, providerId = 'p1') {
  return as(
    user,
    `insert into public.transactions (user_id, account_id, provider_tx_id, booked_at, amount_minor, currency, base_amount_minor, merchant_name, category_id, kind)
     values ($1, $2, $3, now(), -1299, 'GBP', -1299, 'Tesco', 'groceries', 'expense') returning id`,
    [user, accountId, providerId],
  )
}

describe('new user bootstrap', () => {
  it('creates a profile, settings and 18 built-in categories', async () => {
    const r = await as(A, 'select count(*)::int as n from public.categories')
    expect(r.rows[0].n).toBe(18)
    const s = await as(A, 'select base_currency, review_threshold from public.user_settings')
    expect(s.rows[0]).toMatchObject({ base_currency: 'GBP' })
  })
})

describe('row level security', () => {
  let accA: string
  let txA: string

  beforeAll(async () => {
    accA = await seedAccount(A)
    txA = (await seedTx(A, accA)).rows[0].id as string
    await as(A, `insert into public.transaction_notes (transaction_id, user_id, body) values ($1, $2, 'private note')`, [txA, A])
  })

  it('owner can read their own data', async () => {
    expect((await as(A, 'select * from public.transactions')).rows).toHaveLength(1)
    expect((await as(A, 'select * from public.transaction_notes')).rows).toHaveLength(1)
  })

  it("another user cannot see someone else's data", async () => {
    for (const t of ['transactions', 'transaction_notes', 'bank_accounts', 'categories', 'user_settings', 'profiles']) {
      const rows = (await as(B, `select * from public.${t} where ${t === 'profiles' ? 'id' : 'user_id'} = $1`, [A])).rows
      expect(rows, t).toHaveLength(0)
    }
  })

  it("another user cannot update or delete someone else's rows", async () => {
    const upd = await as(B, `update public.transactions set amount_minor = 1 where id = $1`, [txA])
    expect(upd.affectedRows).toBe(0)
    const del = await as(B, `delete from public.transactions where id = $1`, [txA])
    expect(del.affectedRows).toBe(0)
    const still = await as(A, 'select amount_minor from public.transactions where id = $1', [txA])
    expect(Number(still.rows[0].amount_minor)).toBe(-1299)
  })

  it('cannot insert rows on behalf of another user', async () => {
    // Signed in as B, but claiming the row belongs to A.
    await expect(
      as(
        B,
        `insert into public.transactions (user_id, account_id, provider_tx_id, booked_at, amount_minor, currency, base_amount_minor, merchant_name, category_id, kind)
         values ($1, $2, 'forged', now(), -1, 'GBP', -1, 'X', 'other', 'expense')`,
        [A, accA],
      ),
    ).rejects.toThrow(/row-level security/)
    await expect(as(B, `insert into public.budgets (user_id, category_id, period, limit_minor) values ($1, 'groceries', 'monthly', 100)`, [A])).rejects.toThrow(
      /row-level security/,
    )
  })

  it("cannot attach a transaction to another user's account (composite FK)", async () => {
    await expect(
      as(
        B,
        `insert into public.transactions (user_id, account_id, booked_at, amount_minor, currency, base_amount_minor, merchant_name, category_id, kind)
         values ($1, $2, now(), -1, 'GBP', -1, 'X', 'other', 'expense')`,
        [B, accA],
      ),
    ).rejects.toThrow(/foreign key/)
  })

  it('cannot forge a bank connection or read bank secrets', async () => {
    await expect(as(A, `insert into public.bank_connections (user_id, bank, provider) values ($1, 'monzo', 'truelayer')`, [A])).rejects.toThrow(
      /row-level security|permission denied/,
    )
    await expect(as(A, 'select * from public.bank_connection_secrets')).rejects.toThrow(/permission denied/)
  })

  it('signed-out (anon) requests get nothing', async () => {
    await expect(as(null, 'select * from public.transactions')).rejects.toThrow(/permission denied/)
  })
})

describe('data integrity', () => {
  it('prevents duplicate bank transactions per account', async () => {
    const acc = await seedAccount(B)
    await seedTx(B, acc, 'dup-1')
    await expect(seedTx(B, acc, 'dup-1')).rejects.toThrow(/duplicate key/)
    // Upsert on the de-duplication key updates instead of inserting
    await as(
      B,
      `insert into public.transactions (user_id, account_id, provider_tx_id, booked_at, amount_minor, currency, base_amount_minor, merchant_name, category_id, kind, status)
       values ($1, $2, 'dup-1', now(), -1299, 'GBP', -1299, 'Tesco', 'groceries', 'expense', 'booked')
       on conflict (account_id, provider_tx_id) do update set status = excluded.status`,
      [B, acc],
    )
    const n = await as(B, `select count(*)::int as n from public.transactions where provider_tx_id = 'dup-1'`)
    expect(n.rows[0].n).toBe(1)
  })

  it('rejects invalid values', async () => {
    const acc = await seedAccount(B)
    await expect(
      as(
        B,
        `insert into public.transactions (user_id, account_id, booked_at, amount_minor, currency, base_amount_minor, merchant_name, category_id, kind)
         values ($1, $2, now(), -1, 'pounds', -1, 'X', 'other', 'expense')`,
        [B, acc],
      ),
    ).rejects.toThrow()
    await expect(as(B, `insert into public.budgets (user_id, category_id, period, limit_minor) values ($1, 'groceries', 'monthly', -5)`, [B])).rejects.toThrow(
      /check constraint/,
    )
  })

  it('built-in categories cannot be deleted, custom ones can', async () => {
    await expect(as(A, `delete from public.categories where id = 'groceries'`)).rejects.toThrow(/cannot be deleted/)
    await as(A, `insert into public.categories (user_id, id, name) values ($1, 'cat_pets', 'Pets')`, [A])
    const del = await as(A, `delete from public.categories where id = 'cat_pets'`)
    expect(del.affectedRows).toBe(1)
  })

  it("delete_my_financial_data removes only the caller's data", async () => {
    const before = await as(B, 'select count(*)::int as n from public.transactions')
    expect(before.rows[0].n).toBeGreaterThan(0)
    await as(A, 'select public.delete_my_financial_data()')
    expect((await as(A, 'select count(*)::int as n from public.transactions')).rows[0].n).toBe(0)
    expect((await as(A, 'select count(*)::int as n from public.bank_accounts')).rows[0].n).toBe(0)
    expect((await as(A, 'select count(*)::int as n from public.categories')).rows[0].n).toBe(18)
    expect((await as(B, 'select count(*)::int as n from public.transactions')).rows[0].n).toBe(before.rows[0].n)
  })

  it('deleting a user removes all of their data (cascade)', async () => {
    await asAdmin(`delete from auth.users where id = '${B}'`)
    const left = await db.query<{ n: number }>(`select count(*)::int as n from public.transactions where user_id = $1`, [B])
    expect(left.rows[0].n).toBe(0)
  })
})

describe('supabase/setup.sql (the file you paste into Supabase)', () => {
  it('applies cleanly to a fresh database', async () => {
    const fresh = new PGlite()
    await fresh.exec(SUPABASE_STUB)
    await fresh.exec(readFileSync(join(__dirname, '..', 'setup.sql'), 'utf8'))
    const t = await fresh.query<{ n: number }>(`select count(*)::int as n from information_schema.tables where table_schema = 'public'`)
    expect(t.rows[0].n).toBe(15)
    await fresh.close()
  }, 60_000)
})

describe('phase 3: bank connections', () => {
  it('auth states and token secrets are invisible to signed-in users', async () => {
    await asAdmin(`insert into auth.users (id, email) values ('33333333-3333-4333-8333-333333333333', 'c@example.com')`)
    await asAdmin(
      `insert into public.bank_auth_states (state, user_id, provider, bank, expires_at)
       values ('state-abcdefghijklmnop', '33333333-3333-4333-8333-333333333333', 'truelayer', 'monzo', now() + interval '15 minutes')`,
    )
    await expect(as('33333333-3333-4333-8333-333333333333', 'select * from public.bank_auth_states')).rejects.toThrow(/permission denied/)
    await expect(as('33333333-3333-4333-8333-333333333333', `select * from public.consume_bank_auth_state('state-abcdefghijklmnop')`)).rejects.toThrow(
      /permission denied/,
    )
  })
  it('consume_bank_auth_state is single-use (server role)', async () => {
    const first = await db.query(`select * from public.consume_bank_auth_state('state-abcdefghijklmnop')`)
    const second = await db.query(`select * from public.consume_bank_auth_state('state-abcdefghijklmnop')`)
    expect(first.rows).toHaveLength(1)
    expect(second.rows).toHaveLength(0)
  })
  it('stores encrypted tokens as text and the app can read its connections but not secrets', async () => {
    const u = '33333333-3333-4333-8333-333333333333'
    const c = await db.query<{ id: string }>(
      `insert into public.bank_connections (user_id, bank, provider, provider_connection_id) values ($1, 'monzo', 'truelayer', 'cred-1') returning id`,
      [u],
    )
    await db.query(`insert into public.bank_connection_secrets (connection_id, encrypted_access_token) values ($1, 'v1.aaa.bbb')`, [c.rows[0].id])
    expect((await as(u, 'select provider_connection_id from public.bank_connections')).rows).toEqual([{ provider_connection_id: 'cred-1' }])
    await expect(as(u, 'select * from public.bank_connection_secrets')).rejects.toThrow(/permission denied/)
    // The app may disconnect (delete) its own connection; secrets cascade away
    await as(u, 'delete from public.bank_connections where id = $1', [c.rows[0].id])
    expect((await db.query(`select count(*)::int as n from public.bank_connection_secrets`)).rows[0]).toEqual({ n: 0 })
  })
})

describe('permissions on a project with no automatic grants', () => {
  it('lets the server (secret key) manage sign-in states and bank tokens', async () => {
    const state = 'perm-test-state-0123456789abcdef'
    await asServer(`insert into public.bank_auth_states (state, user_id, provider, bank, expires_at) values ($1, $2, 'truelayer', 'monzo', now() + interval '15 minutes')`, [state, A])
    const r = await asServer('select * from public.consume_bank_auth_state($1)', [state])
    expect(r.rows).toHaveLength(1)
    const again = await asServer('select * from public.consume_bank_auth_state($1)', [state])
    expect(again.rows).toHaveLength(0)
    await asServer('select count(*) from public.bank_connection_secrets')
  })

  it('keeps server-only tables and functions away from signed-in users', async () => {
    await expect(as(A, 'select * from public.bank_connection_secrets')).rejects.toThrow(/permission denied/)
    await expect(as(A, 'select * from public.bank_auth_states')).rejects.toThrow(/permission denied/)
    await expect(as(A, `select * from public.consume_bank_auth_state('x')`)).rejects.toThrow(/permission denied/)
  })

  it('gives anonymous visitors no table access at all', async () => {
    await expect(as(null, 'select * from public.categories')).rejects.toThrow(/permission denied/)
  })
})

describe('supported banks', () => {
  it('accepts accounts at every supported bank, including import-only Chase', async () => {
    for (const bank of ['starling', 'natwest', 'lloyds', 'hsbc', 'nationwide', 'barclays', 'chase']) {
      await as(A, `insert into public.bank_accounts (user_id, bank, name, currency) values ($1, $2, 'Test', 'GBP')`, [A, bank])
    }
    await expect(as(A, `insert into public.bank_accounts (user_id, bank, name, currency) values ($1, 'not-a-bank', 'Test', 'GBP')`, [A])).rejects.toThrow(/check/)
  })

  it('only creates bank sign-in links for banks that connect through Open Banking', async () => {
    const ins = (bank: string) =>
      asServer(`insert into public.bank_auth_states (state, user_id, provider, bank, expires_at) values ($1, $2, 'truelayer', $3, now() + interval '15 minutes')`, [`bank-test-${bank}-0123456789`, A, bank])
    await ins('nationwide')
    await ins('barclays')
    await expect(ins('chase')).rejects.toThrow(/check/)
  })
})


describe('notification devices', () => {
  const ins = (endpoint: string, user = A) =>
    asServer(`insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, time_zone) values ($1, $2, $3, $4, 'Europe/London')`, [user, endpoint, 'k'.repeat(87), 'a'.repeat(22)])

  it('are only visible to the server', async () => {
    await ins('https://web.push.apple.com/device-a')
    await expect(as(A, 'select * from public.push_subscriptions')).rejects.toThrow(/permission denied/)
    await expect(as(null, 'select * from public.push_subscriptions')).rejects.toThrow(/permission denied/)
  })

  it('can only point at real push services', async () => {
    await ins('https://fcm.googleapis.com/fcm/send/abc')
    await expect(ins('https://evil.com/push.apple.com/')).rejects.toThrow(/check/)
    await expect(ins('https://evilpush.apple.com/')).rejects.toThrow(/check/)
    await expect(ins('http://web.push.apple.com/x')).rejects.toThrow(/check/)
  })

  it('disappear with the account', async () => {
    const C = '44444444-4444-4444-8444-444444444444'
    await asAdmin(`insert into auth.users (id, email) values ('${C}', 'c@example.com')`)
    await ins('https://web.push.apple.com/device-c', C)
    await asAdmin(`delete from auth.users where id = '${C}'`)
    expect((await asServer('select 1 from public.push_subscriptions where user_id = $1', [C])).rows).toHaveLength(0)
  })
})
