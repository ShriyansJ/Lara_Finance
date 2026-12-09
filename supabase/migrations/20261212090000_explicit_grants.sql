-- =============================================================================
-- Explicit table and function permissions.
--
-- Newer Supabase projects no longer give the API roles access to new tables
-- or functions automatically. Earlier migrations relied on that, so on a new
-- project the app and the bank server got "permission denied". These grants
-- spell out exactly who may do what, and are harmless on older projects.
--
-- Row Level Security still decides WHICH rows a signed-in user can see: these
-- grants only open the door to the table, the policies filter it to their own data.
-- =============================================================================

grant usage on schema public to authenticated, service_role;

-- Signed-in users: their own data (filtered by RLS policies).
grant select, insert, update, delete on table
  public.profiles,
  public.user_settings,
  public.categories,
  public.bank_connections,
  public.bank_accounts,
  public.import_batches,
  public.transactions,
  public.transaction_notes,
  public.merchant_rules,
  public.budgets,
  public.subscriptions,
  public.sync_runs
to authenticated;

-- The server (Edge Functions, secret key) needs every table, including the
-- server-only ones holding encrypted bank tokens and sign-in states.
grant select, insert, update, delete on all tables in schema public to service_role;

-- Never visible to the app or to anonymous visitors.
revoke all on public.bank_connection_secrets, public.bank_auth_states from anon, authenticated;
revoke all on all tables in schema public from anon;

-- Functions.
grant execute on function public.delete_my_financial_data() to authenticated;
grant execute on function public.consume_bank_auth_state(text) to service_role;
