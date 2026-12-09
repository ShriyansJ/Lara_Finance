-- =============================================================================
-- Ledgerlight — initial database schema
--
-- Design rules
--   * Every row belongs to exactly one user (user_id → auth.users) and Row Level
--     Security (RLS) restricts every table to its owner. Multi-user ready.
--   * Money is stored as BIGINT minor units (pence/cents). Never floats.
--   * Timestamps are TIMESTAMPTZ (stored in UTC, displayed in local time).
--   * Child rows reference parents through (user_id, id) composite foreign keys,
--     so a row can never point at another user's account/category even if a
--     client sends a forged id.
--   * Bank tokens live in bank_connection_secrets, which has RLS enabled and NO
--     policies: only the server (service role) can ever read it.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Users: profile + settings
-- ---------------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  created_at   timestamptz not null default now()
);

create table public.user_settings (
  user_id                uuid primary key references auth.users (id) on delete cascade,
  theme                  text not null default 'dark' check (theme in ('dark', 'light', 'system')),
  base_currency          char(3) not null default 'GBP' check (base_currency ~ '^[A-Z]{3}$'),
  week_starts_on         smallint not null default 1 check (week_starts_on in (0, 1)),
  sync_interval_hours    smallint not null default 6 check (sync_interval_hours in (6, 12, 24)),
  auto_sync              boolean not null default true,
  ai_enabled             boolean not null default true,
  ai_share_merchant_names boolean not null default true,
  ai_auto_categorise     boolean not null default true,
  budget_warning_percent smallint not null default 80 check (budget_warning_percent between 50 and 100),
  review_threshold       numeric(3, 2) not null default 0.60 check (review_threshold between 0 and 1),
  updated_at             timestamptz not null default now()
);

create trigger user_settings_updated_at before update on public.user_settings
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Categories (built-in ones are seeded per user; ids are stable text slugs)
-- ---------------------------------------------------------------------------
create table public.categories (
  user_id    uuid not null references auth.users (id) on delete cascade,
  id         text not null check (id ~ '^[a-z0-9_-]{1,64}$'),
  name       text not null check (char_length(name) between 1 and 40),
  icon       text not null default 'CircleDashed' check (char_length(icon) <= 40),
  color      text not null default '#a1a1aa' check (color ~ '^#[0-9a-fA-F]{6}$'),
  category_group text not null default 'spending' check (category_group in ('spending', 'income', 'transfer')),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- ---------------------------------------------------------------------------
-- Bank connections & accounts
-- ---------------------------------------------------------------------------
create table public.bank_connections (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  bank               text not null check (bank in ('monzo', 'revolut', 'santander', 'manual')),
  provider           text not null check (provider in ('truelayer', 'enablebanking', 'monzo')),
  status             text not null default 'connected'
                     check (status in ('connected', 'expiring_soon', 'expired', 'error', 'disconnected')),
  consent_expires_at timestamptz,
  last_synced_at     timestamptz,
  last_sync_error    text check (char_length(last_sync_error) <= 500),
  created_at         timestamptz not null default now(),
  unique (user_id, id)
);
create index bank_connections_user_idx on public.bank_connections (user_id);

-- Server-only secrets (encrypted at rest by the sync function before insert).
create table public.bank_connection_secrets (
  connection_id           uuid primary key references public.bank_connections (id) on delete cascade,
  encrypted_access_token  bytea not null,
  encrypted_refresh_token bytea,
  token_expires_at        timestamptz,
  key_version             smallint not null default 1,
  updated_at              timestamptz not null default now()
);

create table public.bank_accounts (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users (id) on delete cascade,
  connection_id       uuid,
  provider_account_id text,
  bank                text not null check (bank in ('monzo', 'revolut', 'santander', 'manual')),
  name                text not null check (char_length(name) between 1 and 80),
  account_type        text not null default 'current' check (account_type in ('current', 'savings', 'credit_card', 'cash')),
  currency            char(3) not null default 'GBP' check (currency ~ '^[A-Z]{3}$'),
  balance_minor       bigint not null default 0,
  balance_updated_at  timestamptz,
  mask                text check (mask ~ '^[0-9]{2,4}$'),
  include_in_totals   boolean not null default true,
  last_synced_at      timestamptz,
  created_at          timestamptz not null default now(),
  unique (user_id, id),
  unique (connection_id, provider_account_id),
  foreign key (user_id, connection_id) references public.bank_connections (user_id, id) on delete set null (connection_id)
);
create index bank_accounts_user_idx on public.bank_accounts (user_id);

-- ---------------------------------------------------------------------------
-- CSV import batches (lets you undo an import)
-- ---------------------------------------------------------------------------
create table public.import_batches (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  account_id  uuid not null,
  source      text not null check (source in ('monzo_csv', 'revolut_csv', 'santander_txt', 'generic_csv')),
  file_name   text not null check (char_length(file_name) <= 255),
  row_count   integer not null check (row_count >= 0),
  inserted    integer not null check (inserted >= 0),
  duplicates  integer not null check (duplicates >= 0),
  created_at  timestamptz not null default now(),
  unique (user_id, id),
  foreign key (user_id, account_id) references public.bank_accounts (user_id, id) on delete cascade
);
create index import_batches_user_idx on public.import_batches (user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Transactions
-- ---------------------------------------------------------------------------
create table public.transactions (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  account_id        uuid not null,
  -- De-duplication key from the bank / CSV. NULL for manual entries.
  provider_tx_id    text check (char_length(provider_tx_id) <= 200),
  status            text not null default 'booked' check (status in ('pending', 'booked')),
  booked_at         timestamptz not null,
  amount_minor      bigint not null,
  currency          char(3) not null check (currency ~ '^[A-Z]{3}$'),
  base_amount_minor bigint not null,
  merchant_name     text not null check (char_length(merchant_name) between 1 and 200),
  description       text not null default '' check (char_length(description) <= 500),
  category_id       text not null,
  category_source   text not null default 'fallback'
                    check (category_source in ('user', 'merchant_rule', 'builtin_merchant', 'keyword', 'pattern', 'ai', 'fallback')),
  confidence        numeric(3, 2) not null default 0 check (confidence between 0 and 1),
  needs_review      boolean not null default false,
  kind              text not null check (kind in ('expense', 'income', 'transfer', 'refund')),
  excluded          boolean not null default false,
  personal          boolean not null default true,
  is_manual         boolean not null default false,
  -- Other leg of an internal transfer (app-maintained; no FK so both legs can be written in any order).
  transfer_pair_id  uuid,
  import_batch_id   uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (account_id, provider_tx_id),
  foreign key (user_id, account_id) references public.bank_accounts (user_id, id) on delete cascade,
  foreign key (user_id, category_id) references public.categories (user_id, id),
  foreign key (user_id, import_batch_id) references public.import_batches (user_id, id) on delete cascade
);
create index transactions_user_booked_idx on public.transactions (user_id, booked_at desc);
create index transactions_user_category_idx on public.transactions (user_id, category_id, booked_at desc);
create index transactions_account_booked_idx on public.transactions (account_id, booked_at desc);
create index transactions_review_idx on public.transactions (user_id) where needs_review;
create index transactions_import_batch_idx on public.transactions (import_batch_id) where import_batch_id is not null;

create trigger transactions_updated_at before update on public.transactions
  for each row execute function public.set_updated_at();

create table public.transaction_notes (
  transaction_id uuid primary key references public.transactions (id) on delete cascade,
  user_id        uuid not null references auth.users (id) on delete cascade,
  body           text not null check (char_length(body) between 1 and 2000),
  updated_at     timestamptz not null default now()
);
create index transaction_notes_user_idx on public.transaction_notes (user_id);

create trigger transaction_notes_updated_at before update on public.transaction_notes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Merchant rules, budgets, subscriptions
-- ---------------------------------------------------------------------------
create table public.merchant_rules (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  merchant_key   text not null check (char_length(merchant_key) between 1 and 120),
  merchant_label text not null check (char_length(merchant_label) <= 200),
  category_id    text not null,
  created_at     timestamptz not null default now(),
  unique (user_id, merchant_key),
  foreign key (user_id, category_id) references public.categories (user_id, id) on delete cascade
);

create table public.budgets (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  category_id text not null,
  period      text not null check (period in ('monthly', 'weekly')),
  limit_minor bigint not null check (limit_minor > 0),
  created_at  timestamptz not null default now(),
  unique (user_id, category_id, period),
  foreign key (user_id, category_id) references public.categories (user_id, id) on delete cascade
);

-- Detection runs in code; this table stores your decisions (confirm / edit / dismiss).
create table public.subscriptions (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users (id) on delete cascade,
  merchant_key     text not null check (char_length(merchant_key) between 1 and 120),
  status           text not null check (status in ('detected', 'confirmed', 'dismissed')),
  name             text check (char_length(name) <= 80),
  amount_minor     bigint check (amount_minor > 0),
  frequency        text check (frequency in ('weekly', 'monthly', 'quarterly', 'yearly')),
  -- Filled in by the server-side analysis in Phase 4.
  last_payment_at  timestamptz,
  next_expected_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (user_id, merchant_key)
);

create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Synchronisation history
-- ---------------------------------------------------------------------------
create table public.sync_runs (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  connection_id uuid references public.bank_connections (id) on delete cascade,
  trigger_source text not null check (trigger_source in ('scheduled', 'manual', 'reauth')),
  status        text not null check (status in ('running', 'success', 'error')),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  inserted      integer not null default 0,
  updated       integer not null default 0,
  -- Short, non-sensitive error summary only. Never raw API payloads.
  error         text check (char_length(error) <= 500)
);
create index sync_runs_user_idx on public.sync_runs (user_id, started_at desc);

-- =============================================================================
-- Row Level Security
-- =============================================================================
alter table public.profiles                enable row level security;
alter table public.user_settings           enable row level security;
alter table public.categories              enable row level security;
alter table public.bank_connections        enable row level security;
alter table public.bank_connection_secrets enable row level security;
alter table public.bank_accounts           enable row level security;
alter table public.import_batches          enable row level security;
alter table public.transactions            enable row level security;
alter table public.transaction_notes       enable row level security;
alter table public.merchant_rules          enable row level security;
alter table public.budgets                 enable row level security;
alter table public.subscriptions           enable row level security;
alter table public.sync_runs               enable row level security;

-- profiles: id is the user id
create policy "profiles: owner can read"   on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "profiles: owner can update" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Owner-only CRUD for every user_id table (generated to avoid copy/paste mistakes).
do $$
declare
  t text;
begin
  foreach t in array array[
    'user_settings', 'categories', 'bank_accounts', 'import_batches', 'transactions',
    'transaction_notes', 'merchant_rules', 'budgets', 'subscriptions'
  ]
  loop
    execute format('create policy "%1$s: owner can read" on public.%1$I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner can insert" on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner can update" on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy "%1$s: owner can delete" on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))', t);
  end loop;
end;
$$;

-- Bank connections are created/updated by the server (Phase 3). The app may read
-- them and delete (disconnect) its own, but cannot forge a connection.
create policy "bank_connections: owner can read"   on public.bank_connections for select to authenticated using (user_id = (select auth.uid()));
create policy "bank_connections: owner can delete" on public.bank_connections for delete to authenticated using (user_id = (select auth.uid()));

-- Sync history is written by the server; the app can only read it.
create policy "sync_runs: owner can read" on public.sync_runs for select to authenticated using (user_id = (select auth.uid()));

-- bank_connection_secrets: RLS on, no policies → no access for anon/authenticated.
revoke all on public.bank_connection_secrets from anon, authenticated;

-- Anonymous (signed-out) visitors get nothing at all.
revoke all on all tables in schema public from anon;

-- =============================================================================
-- New-user bootstrap: profile, settings, default categories
-- =============================================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  insert into public.user_settings (user_id) values (new.id);
  insert into public.categories (user_id, id, name, icon, color, category_group, is_default) values
    (new.id, 'groceries',     'Groceries',     'ShoppingBasket',    '#34d399', 'spending', true),
    (new.id, 'eating_out',    'Eating out',    'UtensilsCrossed',   '#f59e0b', 'spending', true),
    (new.id, 'takeaways',     'Takeaways',     'Bike',              '#fb923c', 'spending', true),
    (new.id, 'shopping',      'Shopping',      'ShoppingBag',       '#f472b6', 'spending', true),
    (new.id, 'transport',     'Transport',     'TrainFront',        '#38bdf8', 'spending', true),
    (new.id, 'fuel',          'Fuel',          'Fuel',              '#facc15', 'spending', true),
    (new.id, 'bills',         'Bills',         'Receipt',           '#94a3b8', 'spending', true),
    (new.id, 'rent',          'Rent',          'House',             '#818cf8', 'spending', true),
    (new.id, 'entertainment', 'Entertainment', 'Clapperboard',      '#e879f9', 'spending', true),
    (new.id, 'gaming',        'Gaming',        'Gamepad2',          '#a78bfa', 'spending', true),
    (new.id, 'subscriptions', 'Subscriptions', 'Repeat',            '#60a5fa', 'spending', true),
    (new.id, 'travel',        'Travel',        'Plane',             '#2dd4bf', 'spending', true),
    (new.id, 'health',        'Health',        'HeartPulse',        '#f87171', 'spending', true),
    (new.id, 'education',     'Education',     'GraduationCap',     '#4ade80', 'spending', true),
    (new.id, 'other',         'Other',         'CircleDashed',      '#a1a1aa', 'spending', true),
    (new.id, 'salary',        'Salary',        'BriefcaseBusiness', '#22c55e', 'income',   true),
    (new.id, 'other_income',  'Other income',  'HandCoins',         '#86efac', 'income',   true),
    (new.id, 'transfers',     'Transfers',     'ArrowLeftRight',    '#71717a', 'transfer', true);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Built-in categories can be renamed/recoloured but never deleted (transactions fall back to them).
create or replace function public.protect_default_categories()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.is_default then
    raise exception 'Built-in categories cannot be deleted';
  end if;
  return old;
end;
$$;

create trigger categories_protect_defaults
  before delete on public.categories
  for each row
  when (old.is_default and pg_trigger_depth() = 0)
  execute function public.protect_default_categories();

-- =============================================================================
-- "Delete all my financial data" (Settings → Data). Runs with the caller's
-- permissions, so RLS still applies — it can only ever delete your own rows.
-- =============================================================================
create or replace function public.delete_my_financial_data()
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Not signed in';
  end if;
  delete from public.transactions      where user_id = uid;
  delete from public.import_batches    where user_id = uid;
  delete from public.bank_accounts     where user_id = uid;
  delete from public.bank_connections  where user_id = uid;
  delete from public.merchant_rules    where user_id = uid;
  delete from public.budgets           where user_id = uid;
  delete from public.subscriptions     where user_id = uid;
  delete from public.categories        where user_id = uid and not is_default;
end;
$$;

revoke execute on function public.delete_my_financial_data() from public, anon;
grant execute on function public.delete_my_financial_data() to authenticated;
