-- M11-B: Asoschi paneli tahrirlash va audit jurnali
-- Faqat service_role uchun (anon/authenticated ga yopiq).

alter table public.workspaces
  add column if not exists updated_at timestamptz not null default now();

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_email text not null,
  action text not null,
  entity_type text not null,
  entity_id uuid not null,
  workspace_id uuid references public.workspaces (id) on delete set null,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);

create index if not exists admin_audit_log_ws_created_idx
  on public.admin_audit_log (workspace_id, created_at desc);

create index if not exists admin_audit_log_entity_idx
  on public.admin_audit_log (entity_type, entity_id, created_at desc);

alter table public.admin_audit_log enable row level security;

revoke all on table public.admin_audit_log from public, anon, authenticated;
grant select, insert on table public.admin_audit_log to service_role;
