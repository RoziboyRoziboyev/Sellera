-- M30 (PR-A) SQL smoke test: oson_pochta provider, pochta.* topics, pochta_districts,
-- patch_integration_config, apply_pochta_geo_result, sync_pochta_districts, ops_alert for pochta.* dead
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws uuid := gen_random_uuid();
  v_int_id uuid;
  v_cfg jsonb;
  v_status text;
  v_err text;
  v_ok boolean;
  v_dead_pochta_id bigint;
  v_cnt int;
  v_active boolean;
begin
  if public.schema_version() < 24 then
    raise exception 'SMOKE_M30A_FAIL: schema_version() >= 24 kutilgan';
  end if;

  -- 1) Huquqlar: pochta_districts va yangi funksiyalar anon/authenticated ga yopiq
  if has_table_privilege('anon', 'public.pochta_districts', 'SELECT')
     or has_table_privilege('anon', 'public.pochta_districts', 'INSERT')
     or has_table_privilege('anon', 'public.pochta_districts', 'UPDATE')
     or has_table_privilege('anon', 'public.pochta_districts', 'DELETE')
     or has_table_privilege('authenticated', 'public.pochta_districts', 'SELECT')
     or has_table_privilege('authenticated', 'public.pochta_districts', 'INSERT')
     or has_table_privilege('authenticated', 'public.pochta_districts', 'UPDATE')
     or has_table_privilege('authenticated', 'public.pochta_districts', 'DELETE') then
    raise exception 'SMOKE_M30A_FAIL: pochta_districts anon/authenticated uchun ochiq';
  end if;

  if has_function_privilege('anon', 'public.patch_integration_config(uuid,uuid,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.patch_integration_config(uuid,uuid,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.apply_pochta_geo_result(uuid,text,text,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.apply_pochta_geo_result(uuid,text,text,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.sync_pochta_districts(jsonb,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.sync_pochta_districts(jsonb,timestamptz)', 'EXECUTE') then
    raise exception 'SMOKE_M30A_FAIL: M30A RPC funksiyalari anon/authenticated uchun ochiq';
  end if;

  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values (v_ws, 'M30A', 'm30a-' || substr(v_ws::text, 1, 8), -10030001);

  -- 2) oson_pochta provider ruxsat etilgan
  insert into public.integrations (workspace_id, provider, status, config)
  values (v_ws, 'oson_pochta', 'connected', '{"unit_weight_g":500,"key_version":"kv-1"}'::jsonb)
  returning id into v_int_id;

  -- 3) 4 ta pochta.* topic ruxsat etilgan
  insert into public.outbox (workspace_id, topic, payload, dedupe_key, status)
  values
    (v_ws, 'pochta.geo', '{"key_version":"kv-1"}'::jsonb, 'm30a:geo:' || v_ws::text, 'done'),
    (v_ws, 'pochta.sync', '{}'::jsonb, 'm30a:sync:' || v_ws::text, 'done'),
    (v_ws, 'pochta.create', '{}'::jsonb, 'm30a:create:' || v_ws::text, 'done'),
    (v_ws, 'pochta.cancel', '{}'::jsonb, 'm30a:cancel:' || v_ws::text, 'done');

  -- 4) patch_integration_config atomik birlashtiradi
  v_ok := public.patch_integration_config(v_int_id, v_ws, '{"last_webhook_at":"2026-12-22T10:00:00Z"}'::jsonb);
  if not v_ok then
    raise exception 'SMOKE_M30A_FAIL: patch_integration_config birinchi patch true qaytarmadi';
  end if;
  v_ok := public.patch_integration_config(v_int_id, v_ws, '{"test_mode":false}'::jsonb);
  if not v_ok then
    raise exception 'SMOKE_M30A_FAIL: patch_integration_config ikkinchi patch true qaytarmadi';
  end if;

  select config into v_cfg from public.integrations where id = v_int_id;
  if v_cfg->>'last_webhook_at' <> '2026-12-22T10:00:00Z'
     or (v_cfg->>'test_mode')::boolean <> false
     or (v_cfg->>'unit_weight_g')::int <> 500 then
    raise exception 'SMOKE_M30A_FAIL: patch_integration_config eski maydonlarni saqlamadi: %', v_cfg;
  end if;

  -- 5) apply_pochta_geo_result: eski key_version o'zgartirmaydi, mos kelgani yangilaydi
  v_ok := public.apply_pochta_geo_result(v_ws, 'kv-old', 'error', 'wrong', null);
  if v_ok then
    raise exception 'SMOKE_M30A_FAIL: eski key_version yangilab yubordi';
  end if;

  v_ok := public.apply_pochta_geo_result(v_ws, 'kv-1', 'connected', null, '2026-12-22T10:05:00Z'::timestamptz);
  if not v_ok then
    raise exception 'SMOKE_M30A_FAIL: mos key_version yangilanmadi';
  end if;

  select status, last_error, config into v_status, v_err, v_cfg from public.integrations where id = v_int_id;
  if v_status <> 'connected' or v_err is not null or v_cfg->>'key_verified_at' is null then
    raise exception 'SMOKE_M30A_FAIL: apply_pochta_geo_result natijasi noto''g''ri';
  end if;

  -- disabled holatda patch va geo_result ishlamaydi
  update public.integrations set status = 'disabled' where id = v_int_id;
  v_ok := public.patch_integration_config(v_int_id, v_ws, '{"last_webhook_at":"2026-12-22T11:00:00Z"}'::jsonb);
  if v_ok then
    raise exception 'SMOKE_M30A_FAIL: disabled integratsiyani patch qilib bo''lmasligi kerak';
  end if;
  v_ok := public.apply_pochta_geo_result(v_ws, 'kv-1', 'connected', null, '2026-12-22T11:05:00Z'::timestamptz);
  if v_ok then
    raise exception 'SMOKE_M30A_FAIL: disabled integratsiyaga geo_result yozildi';
  end if;

  -- 6) sync_pochta_districts: yo'qolgan tuman active = false bo'ladi
  perform public.sync_pochta_districts(
    '[{"id":999001,"region_id":1,"region_name":"Toshkent shahri","name_uz":"Chilonzor tumani","kind":"district","soato":"1726269","active":true},{"id":999002,"region_id":1,"region_name":"Toshkent shahri","name_uz":"Yunusobod tumani","kind":"district","soato":"1726266","active":true}]'::jsonb,
    '2026-12-22T10:00:00Z'::timestamptz
  );
  perform public.sync_pochta_districts(
    '[{"id":999001,"region_id":1,"region_name":"Toshkent shahri","name_uz":"Chilonzor tumani","kind":"district","soato":"1726269","active":true}]'::jsonb,
    '2026-12-22T10:10:00Z'::timestamptz
  );
  select active into v_active from public.pochta_districts where id = 999002;
  if v_active is distinct from false then
    raise exception 'SMOKE_M30A_FAIL: yo''qolgan tuman active=false bo''lmadi';
  end if;

  -- 7) pochta.geo dead -> Sellera ops guruhiga ogohlantirish yaratiladi
  insert into public.platform_settings (id, ops_chat_id)
  values (1, -10099930)
  on conflict (id) do update set ops_chat_id = -10099930;

  insert into public.outbox (workspace_id, topic, payload, dedupe_key, status, attempts)
  values (v_ws, 'pochta.geo', '{"key_version":"kv-1"}'::jsonb, 'pochta:dead:' || v_ws::text, 'dead', 8)
  returning id into v_dead_pochta_id;

  perform public.enqueue_ops_alerts(50);

  select count(*) into v_cnt
  from public.outbox
  where dedupe_key = 'ops:dead:' || v_dead_pochta_id::text;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M30A_FAIL: pochta.geo dead uchun ops_alert yaratilmadi';
  end if;
end $$;

rollback;
