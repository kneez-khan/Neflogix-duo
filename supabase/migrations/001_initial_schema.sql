-- =====================================================================
-- MarginX (COD Reconciliation & Margin Leak Guard Portal)
-- Initial Supabase Postgres Schema + Strict Row-Level Security (RLS)
-- Security rules:
--   * RLS enabled on every public table
--   * Uses TO authenticated + app_metadata claims (never user_metadata)
--   * UPDATE policies include both USING and WITH CHECK
--   * Money columns use numeric(14,2), never floating point
-- =====================================================================

create extension if not exists pgcrypto;

-- Helper functions (SECURITY INVOKER) reading trusted app_metadata JWT claims
create or replace function public.current_business_id()
returns uuid
language sql
stable
as $$
  select nullif(auth.jwt() -> 'app_metadata' ->> 'business_id', '')::uuid;
$$;

create or replace function public.current_app_role()
returns text
language sql
stable
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'viewer');
$$;

-- 1. Businesses (Tenants)
create table if not exists public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  currency text not null default 'PKR',
  tolerance numeric(14,2) not null default 5.00 check (tolerance >= 0 and tolerance <= 1000),
  sla_days integer not null default 10 check (sla_days >= 1 and sla_days <= 90),
  write_off_limit numeric(14,2) not null default 10000.00 check (write_off_limit >= 0),
  created_at timestamptz not null default now()
);

-- 2. Memberships (Links Supabase Auth users to a business & role)
create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  email text not null,
  role text not null check (role in ('admin','finance','ops','viewer','warehouse','courier')),
  status text not null default 'Active' check (status in ('Active','Invited','Deactivated')),
  courier_id uuid,
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);

-- 3. Couriers & Versioned Rate Cards
create table if not exists public.couriers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  code text not null,
  name text not null,
  contact_name text,
  phone text,
  email text,
  service_areas text,
  sla_days integer not null default 7,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, code)
);

create table if not exists public.rate_cards (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  courier_id uuid not null references public.couriers(id) on delete cascade,
  effective_from date not null,
  effective_to date,
  slab_kg numeric(8,3) not null default 0.500 check (slab_kg > 0),
  base_fee numeric(14,2) not null check (base_fee >= 0),
  extra_slab_fee numeric(14,2) not null check (extra_slab_fee >= 0),
  cod_fee_pct numeric(6,3) not null check (cod_fee_pct >= 0 and cod_fee_pct <= 100),
  rto_fee numeric(14,2) not null check (rto_fee >= 0),
  tax_pct numeric(6,3) not null check (tax_pct >= 0 and tax_pct <= 100),
  created_at timestamptz not null default now()
);

-- 4. Orders
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_no text not null,
  order_date date not null,
  customer text not null,
  phone text,
  city text not null,
  address text,
  sku text not null,
  product text not null,
  qty integer not null default 1 check (qty > 0),
  cod_amount numeric(14,2) not null check (cod_amount >= 0),
  cogs numeric(14,2) not null default 0 check (cogs >= 0),
  weight_kg numeric(8,3) not null check (weight_kg > 0),
  courier_id uuid not null references public.couriers(id),
  tracking_no text not null,
  status text not null check (status in ('Pending','In Transit','Delivered','Returned','Cancelled')),
  delivered_at date,
  returned_at date,
  created_at timestamptz not null default now(),
  unique (business_id, order_no),
  unique (courier_id, tracking_no)
);

-- 5. Settlement Batches & Lines
create table if not exists public.settlement_batches (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  courier_id uuid not null references public.couriers(id),
  batch_ref text not null,
  settlement_date date not null,
  expected_amount numeric(14,2) not null default 0,
  received_amount numeric(14,2) not null default 0,
  deductions numeric(14,2) not null default 0,
  file_sha256 text,
  status text not null default 'Under review' check (status in ('Reconciled','Partially matched','Under review')),
  created_at timestamptz not null default now(),
  unique (business_id, file_sha256)
);

create table if not exists public.settlement_lines (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  batch_id uuid not null references public.settlement_batches(id) on delete cascade,
  order_id uuid references public.orders(id),
  tracking_no text not null,
  courier_status text not null check (courier_status in ('Delivered','Returned')),
  collected_amount numeric(14,2) not null check (collected_amount >= 0),
  delivery_fee numeric(14,2) not null check (delivery_fee >= 0),
  cod_fee numeric(14,2) not null check (cod_fee >= 0),
  rto_fee numeric(14,2) not null check (rto_fee >= 0),
  tax numeric(14,2) not null check (tax >= 0),
  other_deduction numeric(14,2) not null default 0,
  net_amount numeric(14,2) not null,
  billed_weight numeric(8,3) not null default 0.500
);

-- 6. Reconciliation Results & Disputes
create table if not exists public.reconciliation_results (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid references public.orders(id),
  settlement_line_id uuid references public.settlement_lines(id),
  tracking_no text not null,
  courier_id uuid not null references public.couriers(id),
  expected_net numeric(14,2) not null,
  actual_net numeric(14,2),
  variance numeric(14,2) not null,
  exception_type text not null,
  severity text not null check (severity in ('High','Medium','Low')),
  status text not null default 'Open' check (status in ('Open','Under review','Disputed','Accepted','Recovered','Written off')),
  explanation text not null,
  claim_amount numeric(14,2),
  recovered_amount numeric(14,2),
  updated_at timestamptz not null default now()
);

-- 7. Expenses & Append-Only Audit Log
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  expense_date date not null,
  category text not null check (category in ('Packaging','Damage write-off','Warehouse','Marketing','Software','Other')),
  amount numeric(14,2) not null check (amount > 0),
  order_ref text,
  description text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  actor text not null,
  actor_email text not null,
  role text not null,
  category text not null,
  action text not null,
  target text not null,
  details text,
  outcome text not null check (outcome in ('Success','Denied','Failed')),
  created_at timestamptz not null default now()
);

-- 8. AI Portal Chatbot Conversations & Messages
create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  model text,
  prompt_tokens integer,
  completion_tokens integer,
  latency_ms integer,
  created_at timestamptz not null default now()
);

-- =====================================================================
-- Row-Level Security (RLS)
-- =====================================================================
alter table public.businesses enable row level security;
alter table public.memberships enable row level security;
alter table public.couriers enable row level security;
alter table public.rate_cards enable row level security;
alter table public.orders enable row level security;
alter table public.settlement_batches enable row level security;
alter table public.settlement_lines enable row level security;
alter table public.reconciliation_results enable row level security;
alter table public.expenses enable row level security;
alter table public.audit_log enable row level security;
alter table public.chat_conversations enable row level security;
alter table public.chat_messages enable row level security;

-- Businesses
create policy "businesses_select" on public.businesses for select to authenticated
  using (id = public.current_business_id());
create policy "businesses_update_admin" on public.businesses for update to authenticated
  using (id = public.current_business_id() and public.current_app_role() = 'admin')
  with check (id = public.current_business_id() and public.current_app_role() = 'admin');

-- Memberships
create policy "memberships_select" on public.memberships for select to authenticated
  using (business_id = public.current_business_id());
create policy "memberships_admin_insert" on public.memberships for insert to authenticated
  with check (business_id = public.current_business_id() and public.current_app_role() = 'admin');
create policy "memberships_admin_update" on public.memberships for update to authenticated
  using (business_id = public.current_business_id() and public.current_app_role() = 'admin')
  with check (business_id = public.current_business_id() and public.current_app_role() = 'admin');

-- Couriers & Rate Cards
create policy "couriers_select" on public.couriers for select to authenticated
  using (business_id = public.current_business_id());
create policy "couriers_write" on public.couriers for all to authenticated
  using (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance'))
  with check (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance'));

create policy "rate_cards_select" on public.rate_cards for select to authenticated
  using (business_id = public.current_business_id());
create policy "rate_cards_write" on public.rate_cards for all to authenticated
  using (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance'))
  with check (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance'));

-- Orders, Settlements, Reconciliation
create policy "orders_select" on public.orders for select to authenticated
  using (business_id = public.current_business_id());
create policy "orders_write" on public.orders for insert to authenticated
  with check (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance','ops'));

create policy "batches_select" on public.settlement_batches for select to authenticated
  using (business_id = public.current_business_id());
create policy "batches_insert" on public.settlement_batches for insert to authenticated
  with check (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance','ops'));

create policy "lines_select" on public.settlement_lines for select to authenticated
  using (business_id = public.current_business_id());
create policy "lines_insert" on public.settlement_lines for insert to authenticated
  with check (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance','ops'));

create policy "recon_select" on public.reconciliation_results for select to authenticated
  using (business_id = public.current_business_id());
create policy "recon_update" on public.reconciliation_results for update to authenticated
  using (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance','ops'))
  with check (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance','ops'));

-- Expenses (Admin, Finance, Viewer read; Admin, Finance write)
create policy "expenses_select" on public.expenses for select to authenticated
  using (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance','viewer'));
create policy "expenses_insert" on public.expenses for insert to authenticated
  with check (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance'));

-- Audit log (immutable: Admin & Finance select only; insert allowed for authenticated events)
create policy "audit_select" on public.audit_log for select to authenticated
  using (business_id = public.current_business_id() and public.current_app_role() in ('admin','finance'));
create policy "audit_insert" on public.audit_log for insert to authenticated
  with check (business_id = public.current_business_id());

-- Chat Conversations & Messages (Strict user ownership)
create policy "chat_conv_owner" on public.chat_conversations for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "chat_msg_owner" on public.chat_messages for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Private Storage bucket for ScanProof evidence
insert into storage.buckets (id, name, public)
values ('scanproof-evidence', 'scanproof-evidence', false)
on conflict (id) do nothing;

create policy "scanproof_storage_select" on storage.objects for select to authenticated
  using (bucket_id = 'scanproof-evidence' and (storage.foldername(name))[1] = (public.current_business_id())::text);
create policy "scanproof_storage_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'scanproof-evidence' and (storage.foldername(name))[1] = (public.current_business_id())::text);
create policy "scanproof_storage_update" on storage.objects for update to authenticated
  using (bucket_id = 'scanproof-evidence' and (storage.foldername(name))[1] = (public.current_business_id())::text)
  with check (bucket_id = 'scanproof-evidence' and (storage.foldername(name))[1] = (public.current_business_id())::text);
