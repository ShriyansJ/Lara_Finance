-- Hand-tracked accounts (e.g. Revolut Savings, which Revolut doesn't share via
-- Open Banking) can follow the "To Savings" / "From Savings" transfers on a
-- connected account. Shape (validated again by the app):
--   {"sourceAccountId": uuid, "labels": [text], "anchorMinor": int, "anchorAt": timestamptz}
alter table public.bank_accounts add column balance_tracking jsonb
  check (
    balance_tracking is null or (
      jsonb_typeof(balance_tracking) = 'object'
      and jsonb_typeof(balance_tracking -> 'labels') = 'array'
      and jsonb_array_length(balance_tracking -> 'labels') between 1 and 20
      and pg_column_size(balance_tracking) <= 4096
    )
  );
