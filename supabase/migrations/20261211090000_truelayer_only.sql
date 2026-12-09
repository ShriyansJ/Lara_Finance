-- TrueLayer is now the only bank provider (Enable Banking support removed).
-- Unfinished sign-in links from the old provider are dropped (they expire after
-- 15 minutes anyway). If a real Enable Banking connection exists, this
-- migration stops with an error instead of touching it: disconnect it in the
-- app first, then run this again.

delete from public.bank_auth_states where provider <> 'truelayer';

alter table public.bank_connections drop constraint bank_connections_provider_check;
alter table public.bank_connections add constraint bank_connections_provider_check
  check (provider in ('truelayer'));

alter table public.bank_auth_states drop constraint bank_auth_states_provider_check;
alter table public.bank_auth_states add constraint bank_auth_states_provider_check
  check (provider in ('truelayer'));
