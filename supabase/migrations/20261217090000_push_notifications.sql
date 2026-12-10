-- =============================================================================
-- Daily spending notifications.
--
-- One row per device that asked for the midnight "you spent £X yesterday"
-- message. Server-only: the app adds and removes its own device through the
-- "bank" Edge Function, so addresses and keys are never readable by clients.
-- =============================================================================

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- Address at the phone maker's push service. Only known services are allowed,
  -- so the server can never be pointed at an arbitrary address.
  endpoint text not null unique check (
    char_length(endpoint) <= 1000
    and endpoint ~ '^https://([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'
  ),
  p256dh text not null check (char_length(p256dh) between 80 and 100),
  auth text not null check (char_length(auth) between 16 and 40),
  -- IANA name, e.g. Europe/London: decides when midnight is for this device.
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  -- The last day already handled, so a day is never sent twice.
  last_day date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index push_subscriptions_user_idx on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
-- No policies on purpose: only the server (service role) may use this table.
revoke all on public.push_subscriptions from anon, authenticated;
grant select, insert, update, delete on public.push_subscriptions to service_role;
