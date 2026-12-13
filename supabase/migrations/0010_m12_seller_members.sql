-- M12: Sotuvchi kabineti a'zoligi va 0001 RLS/grant tozalash

-- 1) workspace_members jadvalini kengaytirish
alter table public.workspace_members
  add column if not exists email text,
  add column if not exists must_change_password boolean not null default true,
  add column if not exists created_by_email text;

alter table public.workspace_members
  alter column role set default 'viewer';

-- MVP: bitta foydalanuvchi = bitta do'kon (keyin agentlik uchun olib tashlanadi)
create unique index if not exists workspace_members_user_id_uniq
  on public.workspace_members (user_id);

create index if not exists workspace_members_workspace_id_idx
  on public.workspace_members (workspace_id);

-- 2) 0001 dan qolgan RLS select siyosatlarini olib tashlash
drop policy if exists ws_read on public.workspaces;
drop policy if exists members_read on public.workspace_members;
drop policy if exists products_read on public.products;
drop policy if exists funnels_read on public.funnels;
drop policy if exists funnel_offers_read on public.funnel_offers;
drop policy if exists customers_read on public.customers;
drop policy if exists orders_read on public.orders;
drop policy if exists order_events_read on public.order_events;
drop policy if exists payments_read on public.payments;
drop policy if exists capi_events_read on public.capi_events;
drop policy if exists visits_read on public.visits;

-- Siyosatlar olib tashlangandan keyin is_member funksiyasini o'chirish
drop function if exists public.is_member(uuid);

-- 3) Barcha public jadvallardan anon/authenticated/public grantlarini olib tashlash
do $$
declare
  t text;
begin
  foreach t in array array[
    'workspaces',
    'workspace_members',
    'products',
    'funnels',
    'funnel_offers',
    'customers',
    'orders',
    'order_events',
    'payments',
    'integrations',
    'webhook_logs',
    'outbox',
    'capi_events',
    'visits',
    'rate_limits',
    'telegram_updates',
    'admin_audit_log'
  ]
  loop
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $$;

alter table public.workspace_members enable row level security;
grant select, insert, update, delete on table public.workspace_members to service_role;
revoke all on all sequences in schema public from public, anon, authenticated;
