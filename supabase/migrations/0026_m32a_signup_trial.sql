-- M32 PR-A: o'zi ro'yxatdan o'tish, 14 kunlik sinov, tarif chegaralari.
-- Eski do'konlarda plan/access_until = null: cheklovsiz va muddatsiz ishlayveradi.

-- 1) Tariflar (yagona manba)
create table if not exists public.plan_limits (
  plan text primary key check (plan in ('start', 'pro', 'agency')),
  max_active_funnels int not null check (max_active_funnels > 0),
  max_operators int not null check (max_operators > 0),
  max_workspaces int not null check (max_workspaces > 0),
  gapi boolean not null
);

insert into public.plan_limits (plan, max_active_funnels, max_operators, max_workspaces, gapi)
values
  ('start', 1, 1, 1, false),
  ('pro', 5, 3, 1, true),
  ('agency', 20, 10, 5, true)
on conflict (plan) do nothing;

alter table public.plan_limits enable row level security;
revoke all on table public.plan_limits from public, anon, authenticated;
grant select on table public.plan_limits to service_role;

-- 2) Do'kon tarifi va muddati
alter table public.workspaces
  add column if not exists plan text references public.plan_limits (plan),
  add column if not exists is_trial boolean not null default false,
  add column if not exists access_until timestamptz,
  add column if not exists blocked_at timestamptz,
  add column if not exists owner_phone text,
  add column if not exists owner_telegram_id bigint,
  add column if not exists terms_accepted_at timestamptz;

alter table public.workspaces
  add constraint workspaces_owner_phone_format
  check (owner_phone is null or owner_phone ~ '^998[0-9]{9}$');

create unique index if not exists workspaces_owner_phone_uniq
  on public.workspaces (owner_phone)
  where owner_phone is not null;

-- 3) Kabinet a'zolari endi do'kon egasi (operator roli keyingi modulda)
update public.workspace_members set role = 'owner' where role = 'viewer';
alter table public.workspace_members alter column role set default 'owner';

-- 4) Ro'yxatdan o'tishni ochish/yopish
alter table public.platform_settings
  add column if not exists signup_enabled boolean not null default false;

-- 5) Ro'yxatdan o'tish so'rovlari (tokenlarning faqat sha256 xeshi)
create table if not exists public.signup_requests (
  id uuid primary key default gen_random_uuid(),
  browser_token_hash text not null unique,
  telegram_token_hash text not null unique,
  full_name text,
  shop_name text,
  email text,
  phone text,
  telegram_user_id bigint,
  telegram_bound_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'verified', 'completed')),
  workspace_id uuid references public.workspaces (id) on delete set null,
  terms_accepted_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  completed_at timestamptz
);

create index if not exists signup_requests_tg_idx
  on public.signup_requests (telegram_user_id, telegram_bound_at desc)
  where status = 'pending';
create index if not exists signup_requests_created_idx
  on public.signup_requests (created_at);

alter table public.signup_requests enable row level security;
revoke all on table public.signup_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.signup_requests to service_role;

-- 6) Do'kon yangi buyurtma qabul qila oladimi
create or replace function public.workspace_can_sell(
  p_workspace_id uuid,
  p_now timestamptz default now()
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select w.blocked_at is null
       and (w.access_until is null or w.access_until > p_now)
    from public.workspaces w
    where w.id = p_workspace_id
  ), false);
$$;

revoke all on function public.workspace_can_sell(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.workspace_can_sell(uuid, timestamptz) to service_role;

-- 7) Yangi lid: muddat tugagan yoki bloklangan do'konda ochilmaydi.
--    Faqat INSERT: ochiq buyurtma, to'lov, jo'natish va CAPI to'xtamaydi.
create or replace function public.guard_orders_workspace_access()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not public.workspace_can_sell(new.workspace_id, now()) then
    raise exception 'SUBSCRIPTION_INACTIVE' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_orders_workspace_access() from public, anon, authenticated;
grant execute on function public.guard_orders_workspace_access() to service_role;

drop trigger if exists orders_workspace_access_guard on public.orders;
create trigger orders_workspace_access_guard
  before insert on public.orders
  for each row execute function public.guard_orders_workspace_access();

-- 8) Faol sahifalar soni tarif chegarasidan oshmaydi
create or replace function public.guard_funnels_plan_limit()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_plan text;
  v_max int;
  v_active int;
begin
  if new.status <> 'active' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status = 'active' then
    return new;
  end if;

  -- Ikki parallel yoqish bir-birini kutadi
  perform pg_advisory_xact_lock(
    hashtextextended(new.workspace_id::text || ':funnel-limit', 0)
  );

  if not public.workspace_can_sell(new.workspace_id, now()) then
    raise exception 'SUBSCRIPTION_INACTIVE' using errcode = 'P0001';
  end if;

  select w.plan into v_plan
  from public.workspaces w
  where w.id = new.workspace_id;

  if v_plan is null then
    return new;
  end if;

  select pl.max_active_funnels into v_max
  from public.plan_limits pl
  where pl.plan = v_plan;

  select count(*)::int into v_active
  from public.funnels f
  where f.workspace_id = new.workspace_id
    and f.status = 'active'
    and f.id <> new.id;

  if v_active >= v_max then
    raise exception 'PLAN_LIMIT_FUNNELS' using errcode = 'P0001', detail = v_max::text;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_funnels_plan_limit() from public, anon, authenticated;
grant execute on function public.guard_funnels_plan_limit() to service_role;

drop trigger if exists funnels_plan_limit_guard on public.funnels;
create trigger funnels_plan_limit_guard
  before insert or update of status on public.funnels
  for each row execute function public.guard_funnels_plan_limit();

-- 9) Telegram: /start reg_<token> so'rovni shu Telegram akkauntga bog'laydi.
--    Birinchi bog'langan akkaunt egasi bo'ladi, boshqasi egallay olmaydi.
create or replace function public.bind_signup_telegram(
  p_token_hash text,
  p_telegram_user_id bigint,
  p_update_id bigint
)
returns table (result text, shop_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.signup_requests%rowtype;
begin
  insert into public.telegram_updates (update_id)
  values (p_update_id)
  on conflict (update_id) do nothing;
  if not found then
    return query select 'duplicate'::text, null::text;
    return;
  end if;

  select * into v_req
  from public.signup_requests sr
  where sr.telegram_token_hash = p_token_hash
  for update;

  if not found
     or v_req.expires_at <= now()
     or (v_req.telegram_user_id is not null and v_req.telegram_user_id <> p_telegram_user_id) then
    return query select 'invalid'::text, null::text;
    return;
  end if;

  if v_req.status <> 'pending' then
    return query select 'already'::text, v_req.shop_name;
    return;
  end if;

  update public.signup_requests sr
  set telegram_user_id = p_telegram_user_id,
      telegram_bound_at = now()
  where sr.id = v_req.id;

  return query select 'ok'::text, v_req.shop_name;
end;
$$;

revoke all on function public.bind_signup_telegram(text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.bind_signup_telegram(text, bigint, bigint) to service_role;

-- 10) Telegram: yuborilgan kontakt raqamni tasdiqlaydi
create or replace function public.verify_signup_contact(
  p_telegram_user_id bigint,
  p_phone text,
  p_update_id bigint
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.telegram_updates (update_id)
  values (p_update_id)
  on conflict (update_id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  select sr.id into v_id
  from public.signup_requests sr
  where sr.telegram_user_id = p_telegram_user_id
    and sr.status = 'pending'
    and sr.expires_at > now()
  order by sr.telegram_bound_at desc
  limit 1
  for update;

  if not found then
    return 'invalid';
  end if;

  if exists (select 1 from public.workspaces w where w.owner_phone = p_phone) then
    return 'phone_taken';
  end if;

  update public.signup_requests sr
  set phone = p_phone,
      status = 'verified',
      verified_at = now(),
      expires_at = now() + interval '30 minutes'
  where sr.id = v_id;

  return 'ok';
end;
$$;

revoke all on function public.verify_signup_contact(bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.verify_signup_contact(bigint, text, bigint) to service_role;

-- 11) Ro'yxatdan o'tishni yakunlash: do'kon + egasi + 14 kunlik sinov, bitta tranzaksiyada
create or replace function public.complete_seller_signup(
  p_browser_hash text,
  p_user_id uuid,
  p_email text,
  p_slug text,
  p_connect_code text
)
returns table (result text, workspace_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.signup_requests%rowtype;
  v_ws_id uuid;
  v_until timestamptz := now() + interval '14 days';
begin
  select * into v_req
  from public.signup_requests sr
  where sr.browser_token_hash = p_browser_hash
  for update;

  if not found then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;

  if v_req.status = 'completed' then
    return query select 'already'::text, v_req.workspace_id;
    return;
  end if;

  if v_req.status <> 'verified' or v_req.phone is null or v_req.expires_at <= now() then
    return query select 'invalid'::text, null::uuid;
    return;
  end if;

  -- Bitta raqam bilan parallel ikki so'rov ketma-ket bajariladi
  perform pg_advisory_xact_lock(hashtextextended('signup-phone:' || v_req.phone, 0));

  if exists (select 1 from public.workspaces w where w.owner_phone = v_req.phone) then
    return query select 'phone_taken'::text, null::uuid;
    return;
  end if;
  if exists (select 1 from public.workspace_members m where m.user_id = p_user_id) then
    return query select 'user_taken'::text, null::uuid;
    return;
  end if;
  if exists (select 1 from public.workspaces w where w.slug = p_slug) then
    return query select 'slug_taken'::text, null::uuid;
    return;
  end if;

  insert into public.workspaces (
    name, slug, telegram_connect_code, plan, is_trial, access_until,
    owner_phone, owner_telegram_id, terms_accepted_at
  )
  values (
    v_req.shop_name, p_slug, p_connect_code, 'pro', true, v_until,
    v_req.phone, v_req.telegram_user_id, v_req.terms_accepted_at
  )
  returning id into v_ws_id;

  insert into public.workspace_members (
    workspace_id, user_id, role, email, must_change_password, created_by_email
  )
  values (v_ws_id, p_user_id, 'owner', p_email, false, 'signup');

  insert into public.admin_audit_log (
    actor_email, action, entity_type, entity_id, workspace_id, before, after
  )
  values (
    p_email, 'seller.signup', 'workspace', v_ws_id, v_ws_id, null,
    jsonb_build_object('slug', p_slug, 'plan', 'pro', 'is_trial', true, 'access_until', v_until)
  );

  -- Endi kerak bo'lmagan shaxsiy ma'lumot so'rovdan o'chiriladi (asosiysi do'konda qoladi)
  update public.signup_requests sr
  set status = 'completed',
      completed_at = now(),
      workspace_id = v_ws_id,
      full_name = null,
      email = null,
      phone = null,
      telegram_user_id = null
  where sr.id = v_req.id;

  return query select 'ok'::text, v_ws_id;
end;
$$;

revoke all on function public.complete_seller_signup(text, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.complete_seller_signup(text, uuid, text, text, text) to service_role;

-- 12) Asoschi: tarif va muddat
create or replace function public.set_workspace_plan(
  p_workspace_id uuid,
  p_plan text,
  p_access_until timestamptz,
  p_actor_email text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_before jsonb;
begin
  -- Tarifli do'konda muddat, tarifsizda muddatsizlik: yarim holat bo'lmaydi
  if (p_plan is null) <> (p_access_until is null) then
    raise exception 'INVALID_PLAN' using errcode = '22023';
  end if;
  if p_plan is not null and not exists (select 1 from public.plan_limits pl where pl.plan = p_plan) then
    raise exception 'INVALID_PLAN' using errcode = '22023';
  end if;

  select jsonb_build_object('plan', w.plan, 'is_trial', w.is_trial, 'access_until', w.access_until)
  into v_before
  from public.workspaces w
  where w.id = p_workspace_id
  for update;
  if not found then
    raise exception 'WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;

  update public.workspaces w
  set plan = p_plan, access_until = p_access_until, is_trial = false
  where w.id = p_workspace_id;

  insert into public.admin_audit_log (
    actor_email, action, entity_type, entity_id, workspace_id, before, after
  )
  values (
    p_actor_email, 'seller.plan_changed', 'workspace', p_workspace_id, p_workspace_id, v_before,
    jsonb_build_object('plan', p_plan, 'is_trial', false, 'access_until', p_access_until)
  );
end;
$$;

revoke all on function public.set_workspace_plan(uuid, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.set_workspace_plan(uuid, text, timestamptz, text) to service_role;

-- 13) Asoschi: bloklash / blokdan chiqarish
create or replace function public.set_workspace_blocked(
  p_workspace_id uuid,
  p_blocked boolean,
  p_actor_email text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_was timestamptz;
begin
  select w.blocked_at into v_was
  from public.workspaces w
  where w.id = p_workspace_id
  for update;
  if not found then
    raise exception 'WORKSPACE_NOT_FOUND' using errcode = 'P0002';
  end if;
  if (v_was is not null) = p_blocked then
    return;
  end if;

  update public.workspaces w
  set blocked_at = case when p_blocked then now() else null end
  where w.id = p_workspace_id;

  insert into public.admin_audit_log (
    actor_email, action, entity_type, entity_id, workspace_id, before, after
  )
  values (
    p_actor_email,
    case when p_blocked then 'seller.blocked' else 'seller.unblocked' end,
    'workspace', p_workspace_id, p_workspace_id,
    jsonb_build_object('blocked', v_was is not null),
    jsonb_build_object('blocked', p_blocked)
  );
end;
$$;

revoke all on function public.set_workspace_blocked(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.set_workspace_blocked(uuid, boolean, text) to service_role;

-- 14) Muddat eslatmalari: 3 kun, 1 kun qolganda va tugaganda (har bosqich bir marta)
create or replace function public.enqueue_access_reminders(
  p_now timestamptz default now()
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
begin
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  select
    s.id,
    'telegram.send',
    null,
    jsonb_build_object('kind', 'access_reminder', 'days', s.step, 'until', s.until_epoch),
    'access:' || s.id::text || ':' || s.step::text || ':' || s.until_epoch::text
  from (
    select
      w.id,
      floor(extract(epoch from w.access_until))::bigint as until_epoch,
      case
        when w.access_until <= p_now then 0
        when w.access_until <= p_now + interval '1 day' then 1
        else 3
      end as step
    from public.workspaces w
    where w.blocked_at is null
      and w.access_until > p_now - interval '3 days'
      and w.access_until <= p_now + interval '3 days'
      and (w.owner_telegram_id is not null or w.telegram_chat_id is not null)
  ) s
  on conflict (dedupe_key) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.enqueue_access_reminders(timestamptz) from public, anon, authenticated;
grant execute on function public.enqueue_access_reminders(timestamptz) to service_role;

-- 15) Tugallanmagan so'rovlar: 24 soatdan keyin shaxsiy ma'lumot, 30 kundan keyin qator o'chadi
create or replace function public.signup_requests_cleanup()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_scrubbed int;
begin
  delete from public.signup_requests where created_at < now() - interval '30 days';

  update public.signup_requests sr
  set full_name = null, shop_name = null, email = null, phone = null,
      telegram_user_id = null, expires_at = least(sr.expires_at, now())
  where sr.created_at < now() - interval '24 hours'
    and (sr.full_name is not null or sr.shop_name is not null or sr.email is not null
         or sr.phone is not null or sr.telegram_user_id is not null);
  get diagnostics v_scrubbed = row_count;
  return v_scrubbed;
end;
$$;

revoke all on function public.signup_requests_cleanup() from public, anon, authenticated;
grant execute on function public.signup_requests_cleanup() to service_role;

-- Yangi cron kerak emas: soatlik rate_limits_cleanup shuni ham chaqiradi (0003 ta'rifi + bitta qator)
create or replace function public.rate_limits_cleanup()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.rate_limits where expires_at < now();
  get diagnostics v_deleted = row_count;
  perform public.signup_requests_cleanup();
  return v_deleted;
end;
$$;

revoke all on function public.rate_limits_cleanup() from public, anon, authenticated;
grant execute on function public.rate_limits_cleanup() to service_role;

insert into public.schema_migrations (version, name)
values (26, '0026_m32a_signup_trial')
on conflict (version) do nothing;
