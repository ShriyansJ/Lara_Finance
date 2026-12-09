-- =============================================================================
-- Phase 3 — Open Banking connections
-- =============================================================================

-- Provider-side id for the consent (TrueLayer credentials_id).
alter table public.bank_connections add column provider_connection_id text check (char_length(provider_connection_id) <= 200);
alter table public.bank_connections drop constraint bank_connections_provider_check;
alter table public.bank_connections add constraint bank_connections_provider_check
  check (provider in ('truelayer', 'enablebanking'));
create index bank_connections_due_idx on public.bank_connections (status, last_synced_at);

-- Tokens are encrypted by the server (AES-256-GCM, key held only in server
-- secrets) and stored as text ("v1.<iv>.<ciphertext>").
alter table public.bank_connection_secrets
  alter column encrypted_access_token type text using encode(encrypted_access_token, 'escape'),
  alter column encrypted_refresh_token type text using encode(encrypted_refresh_token, 'escape');

-- Single-use OAuth "state" values (CSRF protection for the bank redirect).
create table public.bank_auth_states (
  state          text primary key check (char_length(state) between 16 and 200),
  user_id        uuid not null references auth.users (id) on delete cascade,
  provider       text not null check (provider in ('truelayer', 'enablebanking')),
  bank           text not null check (bank in ('monzo', 'revolut', 'santander')),
  connection_id  uuid references public.bank_connections (id) on delete cascade,
  expires_at     timestamptz not null,
  created_at     timestamptz not null default now()
);
create index bank_auth_states_expiry_idx on public.bank_auth_states (expires_at);

-- Server-only: RLS on, no policies, no grants → invisible to the app.
alter table public.bank_auth_states enable row level security;
revoke all on public.bank_auth_states from anon, authenticated;

-- Atomic "read and delete" so a state can never be used twice, even concurrently.
create or replace function public.consume_bank_auth_state(p_state text)
returns setof public.bank_auth_states
language sql
security definer
set search_path = ''
as $$
  delete from public.bank_auth_states where state = p_state returning *;
$$;
revoke execute on function public.consume_bank_auth_state(text) from public, anon, authenticated;
