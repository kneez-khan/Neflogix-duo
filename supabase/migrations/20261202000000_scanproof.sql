-- =====================================================================
-- MarginX ScanProof · QR parcel scanning & proof management
-- Migration: 20261202000000_scanproof.sql
--
-- Adds ScanProof to the planned MarginX schema (ARCHITECTURE.md §9). It
-- REFERENCES the existing tables and does not duplicate them:
--   public.businesses(id), public.orders(id, business_id, courier_id, tracking_no),
--   public.couriers(id, business_id), public.reconciliation_results(id),
--   auth.users(id), public.memberships(user_id, business_id, role, courier_id)
-- Tenant isolation: every row carries business_id; RLS uses the JWT claims
--   auth.jwt()->>'business_id' and auth.jwt()->>'role' (custom access-token hook).
-- The in-browser API (lib/scanproof/server.ts) mirrors these tables one-to-one.
-- =====================================================================

begin;

-- ---------- roles: Warehouse Staff and Courier Staff ----------
-- memberships.role is text with a check constraint in the base schema; extend it.
alter table public.memberships drop constraint if exists memberships_role_check;
alter table public.memberships add constraint memberships_role_check
  check (role in ('admin', 'finance', 'ops', 'viewer', 'warehouse', 'courier'));
alter table public.memberships add column if not exists courier_id uuid references public.couriers(id);
alter table public.memberships drop constraint if exists memberships_courier_scope;
alter table public.memberships add constraint memberships_courier_scope
  check ((role = 'courier') = (courier_id is not null));

-- ---------- enums ----------
do $$ begin
  create type parcel_status as enum ('QR_GENERATED','AWAITING_PACKING','PACKING_PROOF_UPLOADED','READY_FOR_DISPATCH','HANDED_OVER',
    'IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','DELIVERY_FAILED','RETURN_INITIATED','RETURNED_TO_WAREHOUSE','DISPUTED');
  create type proof_stage as enum ('packing','dispatch','delivery','return');
  create type scan_result as enum ('accepted','duplicate','invalid','revoked','unauthorized','not_found');
  create type scan_purpose as enum ('lookup','packing','dispatch','delivery','return');
  create type verification_state as enum ('unreviewed','verified','rejected');
  create type delivery_source as enum ('staff_upload','courier_provided','courier_confirmation');
  create type package_condition as enum ('Intact','Minor damage','Damaged','Tampered','Missing items','Wrong item');
  create type sp_dispute_status as enum ('Open','Investigating','Awaiting courier','Resolved - seller','Resolved - courier','Closed');
exception when duplicate_object then null; end $$;

-- ---------- helpers ----------
create or replace function public.jwt_business() returns uuid language sql stable as $$ select (auth.jwt()->>'business_id')::uuid $$;
create or replace function public.jwt_role() returns text language sql stable as $$ select auth.jwt()->>'role' $$;
create or replace function public.jwt_courier() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'courier_id','')::uuid $$;
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;

-- ---------- parcels (one per order; survives QR regeneration) ----------
create table if not exists public.parcels (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  order_id uuid not null references public.orders(id),
  courier_id uuid not null references public.couriers(id),
  status parcel_status not null default 'QR_GENERATED',
  status_before_dispute parcel_status,
  visited parcel_status[] not null default array['QR_GENERATED']::parcel_status[],
  created_at timestamptz not null default now(), created_by uuid references auth.users(id),
  updated_at timestamptz not null default now(), deleted_at timestamptz
);
create unique index if not exists parcels_one_live_per_order on public.parcels(order_id) where deleted_at is null;
create index if not exists parcels_business_status on public.parcels(business_id, status) where deleted_at is null;
create index if not exists parcels_courier on public.parcels(business_id, courier_id);
create trigger parcels_touch before update on public.parcels for each row execute function public.touch_updated_at();

-- ---------- parcel_qr_codes ----------
-- token_hash = sha256(token): used for lookup. token_sealed = AES-GCM ciphertext (app-layer key in a
-- server-only secret), used only to reprint labels. The QR payload is "MXP1.<token>" and carries no PII.
create table if not exists public.parcel_qr_codes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  parcel_id uuid not null references public.parcels(id),
  order_id uuid not null references public.orders(id),
  token_hash bytea not null,
  token_sealed bytea not null,
  version int not null check (version >= 1),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(), created_by uuid references auth.users(id),
  revoked_at timestamptz, revoked_by uuid references auth.users(id), revoke_reason text check (char_length(revoke_reason) between 5 and 300),
  constraint qr_revocation_complete check ((status = 'revoked') = (revoked_at is not null))
);
create unique index if not exists qr_token_hash_unique on public.parcel_qr_codes(token_hash);           -- no duplicate tokens, ever
create unique index if not exists qr_one_active_per_parcel on public.parcel_qr_codes(parcel_id) where status = 'active';
create unique index if not exists qr_version_per_parcel on public.parcel_qr_codes(parcel_id, version);

-- ---------- scan_device_logs ----------
create table if not exists public.scan_device_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  user_id uuid not null references auth.users(id),
  at timestamptz not null default now(),
  method text not null check (method in ('camera','manual')),
  user_agent text check (char_length(user_agent) <= 300), platform text, camera text, screen text, online boolean, ip inet
);
create index if not exists device_logs_user on public.scan_device_logs(business_id, user_id, at desc);

-- ---------- parcel_scans (append-only) ----------
create table if not exists public.parcel_scans (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  parcel_id uuid references public.parcels(id),          -- null for invalid / unknown codes
  qr_id uuid references public.parcel_qr_codes(id),
  user_id uuid not null references auth.users(id),
  actor_role text not null,
  at timestamptz not null default now(),
  result scan_result not null, purpose scan_purpose not null, method text not null check (method in ('camera','manual')),
  code_hash bytea not null,                               -- sha256 of what was scanned; the raw code is never stored
  message text not null,
  device_log_id uuid references public.scan_device_logs(id)
);
create index if not exists scans_parcel on public.parcel_scans(parcel_id, at desc);
create index if not exists scans_business_time on public.parcel_scans(business_id, at desc);
create index if not exists scans_duplicate_probe on public.parcel_scans(parcel_id, user_id, purpose, at desc) where result = 'accepted';

-- ---------- parcel_proofs ----------
create table if not exists public.parcel_proofs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  parcel_id uuid not null references public.parcels(id),
  stage proof_stage not null,
  created_at timestamptz not null default now(), created_by uuid not null references auth.users(id), created_by_role text not null,
  condition package_condition,
  courier_id uuid references public.couriers(id), tracking_no text check (tracking_no ~ '^[A-Z0-9-]{6,40}$'),
  delivery_source delivery_source, delivery_reference text, recipient_name text,
  return_reason text, issues text[], notes text check (char_length(notes) <= 1000),
  verification verification_state not null default 'unreviewed',
  verified_by uuid references auth.users(id), verified_at timestamptz, verification_note text,
  constraint proof_stage_fields check (
    (stage <> 'dispatch' or (courier_id is not null and tracking_no is not null)) and
    (stage <> 'delivery' or delivery_source is not null) and
    (stage not in ('packing','return') or condition is not null) and
    (stage <> 'return' or return_reason is not null)),
  constraint proof_separation_of_duties check (verified_by is null or verified_by <> created_by)
);
create index if not exists proofs_parcel on public.parcel_proofs(parcel_id, stage);
create index if not exists proofs_pending on public.parcel_proofs(business_id) where verification = 'unreviewed';

-- ---------- proof_attachments (file metadata; binaries in Storage bucket "evidence") ----------
create table if not exists public.proof_attachments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  proof_id uuid not null references public.parcel_proofs(id),
  parcel_id uuid not null references public.parcels(id),
  stage proof_stage not null,
  storage_path text not null unique,                      -- {business_id}/{parcel_id}/{uuid}.jpg
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')),
  bytes int not null check (bytes > 0 and bytes <= 2621440),
  width int check (width between 0 and 20000), height int check (height between 0 and 20000),
  sha256 bytea not null,
  original_name text check (char_length(original_name) <= 120),
  uploaded_by uuid not null references auth.users(id), uploaded_at timestamptz not null default now(),
  deleted_at timestamptz, deleted_by uuid references auth.users(id), deleted_reason text,
  constraint attachment_soft_delete check ((deleted_at is null) = (deleted_reason is null))
);
create unique index if not exists attachments_no_duplicate_photo on public.proof_attachments(parcel_id, sha256) where deleted_at is null;
create index if not exists attachments_proof on public.proof_attachments(proof_id);

-- ---------- parcel_verifications (append-only reviewer decisions) ----------
create table if not exists public.parcel_verifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  proof_id uuid not null references public.parcel_proofs(id),
  parcel_id uuid not null references public.parcels(id),
  decision verification_state not null check (decision in ('verified','rejected')),
  note text, by_user uuid not null references auth.users(id), at timestamptz not null default now()
);
create index if not exists verifications_parcel on public.parcel_verifications(parcel_id, at);

-- ---------- parcel_timeline (append-only) ----------
create table if not exists public.parcel_timeline (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  parcel_id uuid not null references public.parcels(id),
  at timestamptz not null default now(),
  status parcel_status not null, from_status parcel_status,
  event text not null, actor uuid references auth.users(id), actor_role text not null,  -- actor null = system
  note text, proof_id uuid references public.parcel_proofs(id), scan_id uuid references public.parcel_scans(id),
  verification verification_state
);
create index if not exists timeline_parcel on public.parcel_timeline(parcel_id, at);

-- ---------- parcel_disputes (linked to Dispute Management / COD reconciliation) ----------
create table if not exists public.parcel_disputes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  ref text not null,
  parcel_id uuid not null references public.parcels(id),
  recon_result_id uuid references public.reconciliation_results(id),
  reason text not null check (reason in ('Not delivered','COD not remitted','Damaged in transit','Missing items','Wrong item','Return not received','Other')),
  status sp_dispute_status not null default 'Open',
  amount numeric(14,2) not null default 0 check (amount >= 0),
  assignee uuid references auth.users(id),
  notes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), created_by uuid not null references auth.users(id), updated_at timestamptz not null default now(),
  unique (business_id, ref)
);
create unique index if not exists one_open_dispute_per_parcel on public.parcel_disputes(parcel_id)
  where status not in ('Resolved - seller','Resolved - courier','Closed');
create trigger disputes_touch before update on public.parcel_disputes for each row execute function public.touch_updated_at();

-- ---------- evidence_history (append-only modification log) ----------
create table if not exists public.evidence_history (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id),
  entity text not null check (entity in ('attachment','proof')), entity_id uuid not null,
  parcel_id uuid not null references public.parcels(id),
  action text not null, detail text, by_user uuid not null references auth.users(id), at timestamptz not null default now()
);
create index if not exists evidence_history_parcel on public.evidence_history(parcel_id, at);

-- ---------- settings ----------
create table if not exists public.scanproof_settings (
  business_id uuid primary key references public.businesses(id),
  auto_generate_on_import boolean not null default true,
  eligible_statuses text[] not null default array['Pending','In Transit'],
  duplicate_window_sec int not null default 120 check (duplicate_window_sec between 10 and 3600),
  allow_manual_reference boolean not null default true,
  min_packing_photos int not null default 1 check (min_packing_photos between 1 and 8),
  min_dispatch_photos int not null default 1 check (min_dispatch_photos between 1 and 8),
  min_return_photos int not null default 1 check (min_return_photos between 1 and 8),
  link_ttl_sec int not null default 300 check (link_ttl_sec between 30 and 3600),
  default_label_format text not null default 'a4' check (default_label_format in ('a4','thermal')),
  updated_at timestamptz not null default now(), updated_by uuid references auth.users(id)
);

-- ---------- integrity triggers ----------
-- Append-only tables: no UPDATE / DELETE, even for the service role, except via migration.
create or replace function public.reject_mutation() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name using errcode = '42501'; end $$;
create trigger scans_append_only before update or delete on public.parcel_scans for each row execute function public.reject_mutation();
create trigger timeline_append_only before update or delete on public.parcel_timeline for each row execute function public.reject_mutation();
create trigger verifications_append_only before update or delete on public.parcel_verifications for each row execute function public.reject_mutation();
create trigger evidence_history_append_only before update or delete on public.evidence_history for each row execute function public.reject_mutation();
-- Attachments: only soft delete may change, and never while a dispute on the parcel is not Closed (legal hold).
create or replace function public.attachments_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'evidence is never hard-deleted' using errcode = '42501'; end if;
  if (new.sha256, new.storage_path, new.bytes, new.proof_id) is distinct from (old.sha256, old.storage_path, old.bytes, old.proof_id) then
    raise exception 'evidence files are immutable' using errcode = '42501'; end if;
  if new.deleted_at is not null and old.deleted_at is null and exists (select 1 from public.parcel_disputes d where d.parcel_id = new.parcel_id and d.status <> 'Closed') then
    raise exception 'legal hold: parcel has an active dispute' using errcode = '42501'; end if;
  return new;
end $$;
create trigger attachments_guard before update or delete on public.proof_attachments for each row execute function public.attachments_guard();

-- ---------- RLS ----------
alter table public.parcels enable row level security;
alter table public.parcel_qr_codes enable row level security;
alter table public.parcel_scans enable row level security;
alter table public.parcel_proofs enable row level security;
alter table public.proof_attachments enable row level security;
alter table public.parcel_verifications enable row level security;
alter table public.parcel_timeline enable row level security;
alter table public.parcel_disputes enable row level security;
alter table public.scan_device_logs enable row level security;
alter table public.evidence_history enable row level security;
alter table public.scanproof_settings enable row level security;

-- Courier Staff only see parcels for their own courier company.
create or replace function public.can_see_parcel(p uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.parcels x where x.id = p and x.business_id = jwt_business() and x.deleted_at is null
                 and (jwt_role() <> 'courier' or x.courier_id = jwt_courier()))
$$;

create policy parcels_read on public.parcels for select using (business_id = jwt_business() and (jwt_role() <> 'courier' or courier_id = jwt_courier()));
create policy parcels_write on public.parcels for update using (business_id = jwt_business() and jwt_role() in ('admin','ops','warehouse','courier','finance'));
create policy parcels_insert on public.parcels for insert with check (business_id = jwt_business() and jwt_role() in ('admin','ops'));

create policy qr_read on public.parcel_qr_codes for select using (can_see_parcel(parcel_id));
create policy qr_insert on public.parcel_qr_codes for insert with check (business_id = jwt_business() and jwt_role() in ('admin','ops'));
create policy qr_revoke on public.parcel_qr_codes for update using (business_id = jwt_business() and jwt_role() in ('admin','ops'));

create policy scans_read on public.parcel_scans for select using (business_id = jwt_business() and (parcel_id is null and user_id = auth.uid() or parcel_id is not null and can_see_parcel(parcel_id)) and jwt_role() <> 'viewer');
create policy scans_insert on public.parcel_scans for insert with check (business_id = jwt_business() and user_id = auth.uid() and jwt_role() in ('admin','ops','warehouse','courier'));
create policy device_insert on public.scan_device_logs for insert with check (business_id = jwt_business() and user_id = auth.uid());
create policy device_read on public.scan_device_logs for select using (business_id = jwt_business() and (user_id = auth.uid() or jwt_role() in ('admin','finance','ops')));

create policy proofs_read on public.parcel_proofs for select using (can_see_parcel(parcel_id) and jwt_role() <> 'viewer');
create policy proofs_insert on public.parcel_proofs for insert with check (business_id = jwt_business() and created_by = auth.uid() and (
  (stage = 'packing'  and jwt_role() in ('admin','ops','warehouse')) or
  (stage = 'dispatch' and jwt_role() in ('admin','ops','warehouse','courier')) or
  (stage = 'delivery' and jwt_role() in ('admin','ops','courier')) or
  (stage = 'return'   and jwt_role() in ('admin','ops','warehouse'))));
create policy proofs_verify on public.parcel_proofs for update using (business_id = jwt_business() and jwt_role() in ('admin','finance'));

create policy attachments_read on public.proof_attachments for select using (can_see_parcel(parcel_id) and jwt_role() <> 'viewer' and (deleted_at is null or jwt_role() = 'admin'));
create policy attachments_insert on public.proof_attachments for insert with check (business_id = jwt_business() and uploaded_by = auth.uid());
create policy attachments_soft_delete on public.proof_attachments for update using (business_id = jwt_business() and jwt_role() = 'admin');

create policy verifications_read on public.parcel_verifications for select using (can_see_parcel(parcel_id) and jwt_role() <> 'viewer');
create policy verifications_insert on public.parcel_verifications for insert with check (business_id = jwt_business() and by_user = auth.uid() and jwt_role() in ('admin','finance'));
create policy timeline_read on public.parcel_timeline for select using (can_see_parcel(parcel_id));
create policy timeline_insert on public.parcel_timeline for insert with check (business_id = jwt_business());
create policy history_read on public.evidence_history for select using (can_see_parcel(parcel_id) and jwt_role() <> 'viewer');
create policy history_insert on public.evidence_history for insert with check (business_id = jwt_business() and by_user = auth.uid());

create policy disputes_read on public.parcel_disputes for select using (business_id = jwt_business() and jwt_role() in ('admin','finance','ops'));
create policy disputes_write on public.parcel_disputes for all using (business_id = jwt_business() and jwt_role() in ('admin','finance')) with check (business_id = jwt_business() and jwt_role() in ('admin','finance'));

create policy settings_read on public.scanproof_settings for select using (business_id = jwt_business());
create policy settings_write on public.scanproof_settings for all using (business_id = jwt_business() and jwt_role() = 'admin') with check (business_id = jwt_business() and jwt_role() = 'admin');

-- ---------- private evidence bucket ----------
-- Objects at {business_id}/{parcel_id}/{uuid}.jpg. No public URLs: the API issues signed URLs
-- (createSignedUrl, TTL = scanproof_settings.link_ttl_sec) after its own permission check.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 2621440, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create policy evidence_objects_read on storage.objects for select using (
  bucket_id = 'evidence' and (storage.foldername(name))[1]::uuid = jwt_business() and can_see_parcel(((storage.foldername(name))[2])::uuid) and jwt_role() <> 'viewer');
create policy evidence_objects_insert on storage.objects for insert with check (
  bucket_id = 'evidence' and (storage.foldername(name))[1]::uuid = jwt_business() and jwt_role() in ('admin','ops','warehouse','courier'));
-- no UPDATE / DELETE policy on evidence objects: files are immutable.

commit;
