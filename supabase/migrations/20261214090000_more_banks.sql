-- More UK banks: Starling, NatWest, Lloyds, HSBC UK and Nationwide connect
-- through Open Banking (TrueLayer). Chase UK has no Open Banking access, so it
-- can be used for imported / hand-tracked accounts only (not for connections).

alter table public.bank_connections drop constraint bank_connections_bank_check;
alter table public.bank_connections add constraint bank_connections_bank_check
  check (bank in ('monzo', 'revolut', 'santander', 'starling', 'natwest', 'lloyds', 'hsbc', 'nationwide', 'chase', 'manual'));

alter table public.bank_accounts drop constraint bank_accounts_bank_check;
alter table public.bank_accounts add constraint bank_accounts_bank_check
  check (bank in ('monzo', 'revolut', 'santander', 'starling', 'natwest', 'lloyds', 'hsbc', 'nationwide', 'chase', 'manual'));

-- Sign-in links are only ever created for banks that can actually connect.
alter table public.bank_auth_states drop constraint bank_auth_states_bank_check;
alter table public.bank_auth_states add constraint bank_auth_states_bank_check
  check (bank in ('monzo', 'revolut', 'santander', 'starling', 'natwest', 'lloyds', 'hsbc', 'nationwide'));
