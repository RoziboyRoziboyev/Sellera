\set ON_ERROR_STOP on

do $$
declare
  v_rls_enabled boolean;
  v_has_ws_updated_at boolean;
  v_has_before_after boolean;
  v_ws_id uuid := '00000000-0000-4000-8000-000000009101';
  v_audit_id uuid;
  v_count int;
begin
  -- 1. workspaces.updated_at ustuni mavjud va NOT NULL
  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'workspaces'
      and column_name = 'updated_at'
      and is_nullable = 'NO'
  ) into v_has_ws_updated_at;

  if not v_has_ws_updated_at then
    raise exception 'workspaces.updated_at ustuni topilmadi yoki nullable';
  end if;

  -- 2. admin_audit_log before/after ustunlari va RLS yoqilgan
  select count(*) = 2
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'admin_audit_log'
    and column_name in ('before', 'after')
    and data_type = 'jsonb'
  into v_has_before_after;

  if not v_has_before_after then
    raise exception 'admin_audit_log before/after jsonb ustunlari topilmadi';
  end if;

  select c.relrowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'admin_audit_log'
  into v_rls_enabled;

  if v_rls_enabled is distinct from true then
    raise exception 'admin_audit_log jadvalida RLS yoqilmagan';
  end if;

  -- 3. anon va authenticated uchun ruxsatlar yopiq, service_role uchun ochiq
  if has_table_privilege('anon', 'public.admin_audit_log', 'SELECT')
     or has_table_privilege('anon', 'public.admin_audit_log', 'INSERT') then
    raise exception 'anon uchun admin_audit_log ruxsati berilgan';
  end if;

  if has_table_privilege('authenticated', 'public.admin_audit_log', 'SELECT')
     or has_table_privilege('authenticated', 'public.admin_audit_log', 'INSERT') then
    raise exception 'authenticated uchun admin_audit_log ruxsati berilgan';
  end if;

  if not has_table_privilege('service_role', 'public.admin_audit_log', 'SELECT')
     or not has_table_privilege('service_role', 'public.admin_audit_log', 'INSERT') then
    raise exception 'service_role uchun admin_audit_log ruxsati yoq';
  end if;

  -- 4. Test yozuvi (before/after) va tozalash
  insert into public.workspaces (id, name, slug, telegram_connect_code)
  values (v_ws_id, 'Smoke M11 Do''kon', 'smoke-m11-shop', 'SMOKE_M11_CODE')
  on conflict (id) do nothing;

  insert into public.admin_audit_log (
    actor_email,
    action,
    entity_type,
    entity_id,
    workspace_id,
    before,
    after
  )
  values (
    'founder@sellera.uz',
    'seller.created',
    'workspace',
    v_ws_id,
    v_ws_id,
    null,
    '{"slug":"smoke-m11-shop"}'::jsonb
  )
  returning id into v_audit_id;

  select count(*) into v_count
  from public.admin_audit_log
  where id = v_audit_id and workspace_id = v_ws_id;

  if v_count <> 1 then
    raise exception 'admin_audit_log yozuvi topilmadi';
  end if;

  delete from public.admin_audit_log where id = v_audit_id;
  delete from public.workspaces where id = v_ws_id;

  raise notice 'smoke_m11: OK';
end $$;
