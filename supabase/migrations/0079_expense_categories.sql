-- Expense categories added with "Other → name it": saved once for the whole team (admin and accounts), offered in the
-- Category list from then on, and removable again. Built-in categories live in the app and are not stored here.

create table if not exists expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists expense_categories_name_key on expense_categories (lower(btrim(name)));

alter table expense_categories enable row level security;
revoke all on expense_categories from anon;
grant select, insert, delete on expense_categories to authenticated;
drop policy if exists expense_categories_rw on expense_categories;
create policy expense_categories_rw on expense_categories for all to authenticated
  using (has_perm('invoices', 'approve')) with check (has_perm('invoices', 'approve'));
drop trigger if exists expense_categories_audit on expense_categories;
create trigger expense_categories_audit after insert or update or delete on expense_categories for each row execute function audit_row();

notify pgrst, 'reload schema';
