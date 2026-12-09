-- Domowy Budżet: schemat startowy
-- Uruchom w Supabase Dashboard -> SQL Editor -> New query.
-- UWAGA: skrypt tworzy tabele i polityki RLS. Nie udostępnia klucza service_role.

create extension if not exists pgcrypto;

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Nasz dom',
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id),
  unique (user_id)
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('expense','income')),
  color text not null default '#7186b8',
  icon text,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (household_id, name, kind)
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  kind text not null check (kind in ('expense','income')),
  amount_grosz bigint not null check (amount_grosz > 0),
  description text,
  category_id uuid references public.categories(id) on delete set null,
  transaction_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.monthly_budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  month date not null,
  limit_grosz bigint not null check (limit_grosz >= 0),
  unique (household_id, month)
);

create table if not exists public.category_budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  month date not null,
  limit_grosz bigint not null check (limit_grosz >= 0),
  unique (household_id, category_id, month)
);

create table if not exists public.recurring_bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  amount_grosz bigint not null check (amount_grosz > 0),
  category_id uuid references public.categories(id) on delete set null,
  due_day int check (due_day between 1 and 31),
  frequency text not null default 'monthly' check (frequency in ('monthly','quarterly','yearly')),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.bill_occurrences (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recurring_bill_id uuid not null references public.recurring_bills(id) on delete cascade,
  due_date date not null,
  status text not null default 'pending' check (status in ('pending','paid','skipped')),
  transaction_id uuid references public.transactions(id) on delete set null,
  unique (recurring_bill_id, due_date)
);

create or replace function public.is_household_member(target_household uuid)
returns boolean language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.household_members hm
    where hm.household_id = target_household and hm.user_id = auth.uid()
  );
$$;

create or replace function public.create_household(household_name text default 'Nasz dom')
returns uuid language plpgsql security definer
set search_path = public
as $$
declare new_id uuid;
begin
  if auth.uid() is null then raise exception 'Musisz być zalogowany.'; end if;
  if exists (select 1 from public.household_members where user_id = auth.uid()) then
    raise exception 'To konto jest już przypisane do gospodarstwa.';
  end if;
  insert into public.households(name) values (coalesce(nullif(trim(household_name),''),'Nasz dom')) returning id into new_id;
  insert into public.household_members(household_id,user_id,role) values (new_id,auth.uid(),'owner');
  insert into public.categories(household_id,name,kind,color,icon) values
    (new_id,'Jedzenie i zakupy','expense','#6c8cff','shopping-basket'),
    (new_id,'Dom i mieszkanie','expense','#38a6a0','house'),
    (new_id,'Samochód i paliwo','expense','#e3a34b','car'),
    (new_id,'Dzieci','expense','#b07bd5','users'),
    (new_id,'Zdrowie','expense','#e17c8c','heart-pulse'),
    (new_id,'Restauracje','expense','#d58a55','utensils'),
    (new_id,'Rozrywka','expense','#7d91d8','ticket'),
    (new_id,'Ubrania','expense','#9a9fa9','shirt'),
    (new_id,'Podróże i wakacje','expense','#4d9acb','plane'),
    (new_id,'Abonamenty','expense','#6eaa78','smartphone'),
    (new_id,'Inne wydatki','expense','#8b96a8','ellipsis'),
    (new_id,'Wynagrodzenie','income','#36a879','wallet'),
    (new_id,'Premie','income','#36a879','gift'),
    (new_id,'Dodatkowe dochody','income','#36a879','plus-circle'),
    (new_id,'Zwroty','income','#36a879','undo'),
    (new_id,'Inne przychody','income','#36a879','ellipsis');
  return new_id;
end;
$$;

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.categories enable row level security;
alter table public.transactions enable row level security;
alter table public.monthly_budgets enable row level security;
alter table public.category_budgets enable row level security;
alter table public.recurring_bills enable row level security;
alter table public.bill_occurrences enable row level security;

create policy "members can view own household" on public.households for select using (public.is_household_member(id));
create policy "members can view membership" on public.household_members for select using (public.is_household_member(household_id));
create policy "members manage categories" on public.categories for all using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));
create policy "members manage transactions" on public.transactions for all using (public.is_household_member(household_id)) with check (public.is_household_member(household_id) and created_by in (select user_id from public.household_members where household_id = transactions.household_id));
create policy "members manage monthly budgets" on public.monthly_budgets for all using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));
create policy "members manage category budgets" on public.category_budgets for all using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));
create policy "members manage recurring bills" on public.recurring_bills for all using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));
create policy "members manage bill occurrences" on public.bill_occurrences for all using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));

grant execute on function public.create_household(text) to authenticated;
grant execute on function public.is_household_member(uuid) to authenticated;
