-- Barclays connects through Open Banking (TrueLayer).

alter table public.bank_connections drop constraint bank_connections_bank_check;
alter table public.bank_connections add constraint bank_connections_bank_check
  check (bank in ('monzo', 'revolut', 'santander', 'starling', 'natwest', 'lloyds', 'hsbc', 'nationwide', 'barclays', 'chase', 'manual'));

alter table public.bank_accounts drop constraint bank_accounts_bank_check;
alter table public.bank_accounts add constraint bank_accounts_bank_check
  check (bank in ('monzo', 'revolut', 'santander', 'starling', 'natwest', 'lloyds', 'hsbc', 'nationwide', 'barclays', 'chase', 'manual'));

alter table public.bank_auth_states drop constraint bank_auth_states_bank_check;
alter table public.bank_auth_states add constraint bank_auth_states_bank_check
  check (bank in ('monzo', 'revolut', 'santander', 'starling', 'natwest', 'lloyds', 'hsbc', 'nationwide', 'barclays'));
