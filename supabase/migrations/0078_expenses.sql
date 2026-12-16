-- Other expenses (Accounts): vendor payments, rent, salaries, utilities, travel, courier, equipment… each with the date,
-- category, who was paid, amount (+ GST), paid / pending (with a due date), payment mode, transaction ID, the account it
-- was paid from, bill number, a description, an optional link to a lab or an order, and the payment receipt (a file in
-- the private bucket `expense-receipts`). Admin and accounts only (the same rule as purchase bills and lab payments).
-- An expense paid to a lab also counts as paid to that lab (lab-wise payable).

create table if not exists expenses (
  id uuid primary key default gen_random_uuid(),
  code text unique,
  spent_on date not null default ((now() at time zone 'Asia/Kolkata')::date),
  category text not null check (length(btrim(category)) between 1 and 60),
  payee text check (payee is null or length(payee) <= 120),
  lab_id uuid references labs(id) on delete set null,
  order_id uuid references orders(id) on delete set null,
  description text check (description is null or length(description) <= 1000),
  amount numeric(12,2) not null check (amount > 0),
  gst_amount numeric(12,2) not null default 0 check (gst_amount >= 0),
  status text not null default 'paid' check (status in ('paid', 'pending')),
  due_on date,
  mode text check (mode is null or mode in ('cash', 'upi', 'bank_transfer', 'cheque', 'card', 'other')),
  txn_ref text check (txn_ref is null or length(txn_ref) <= 80),
  paid_from text check (paid_from is null or length(paid_from) <= 80),
  bill_no text check (bill_no is null or length(bill_no) <= 60),
  receipt_path text,
  receipt_name text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists expenses_spent_on_idx on expenses(spent_on desc);
create index if not exists expenses_lab_idx on expenses(lab_id);

-- EXP2026-001 style codes, and updated_at
create or replace function expenses_before() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.code is null then
    new.code := next_code('expense-' || extract(year from new.spent_on)::int, 'EXP' || extract(year from new.spent_on)::int || '-', 3);
  end if;
  if tg_op = 'UPDATE' then new.code := old.code; new.created_by := old.created_by; new.created_at := old.created_at; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists expenses_before on expenses;
create trigger expenses_before before insert or update on expenses for each row execute function expenses_before();

alter table expenses enable row level security;
revoke all on expenses from anon;
grant select, insert, update, delete on expenses to authenticated;
drop policy if exists expenses_rw on expenses;
create policy expenses_rw on expenses for all to authenticated using (has_perm('invoices', 'approve')) with check (has_perm('invoices', 'approve'));
drop trigger if exists expenses_audit on expenses;
create trigger expenses_audit after insert or update or delete on expenses for each row execute function audit_row();

-- receipts
insert into storage.buckets (id, name, public, file_size_limit) values ('expense-receipts', 'expense-receipts', false, 26214400)
  on conflict (id) do nothing;
drop policy if exists expense_receipts_read on storage.objects;
drop policy if exists expense_receipts_write on storage.objects;
drop policy if exists expense_receipts_delete on storage.objects;
create policy expense_receipts_read   on storage.objects for select to authenticated using (bucket_id = 'expense-receipts' and has_perm('invoices', 'approve'));
create policy expense_receipts_write  on storage.objects for insert to authenticated with check (bucket_id = 'expense-receipts' and has_perm('invoices', 'approve'));
create policy expense_receipts_delete on storage.objects for delete to authenticated using (bucket_id = 'expense-receipts' and has_perm('invoices', 'approve'));

notify pgrst, 'reload schema';
