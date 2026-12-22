-- M29 (PR-B) SQL smoke test: crm_webhook provider, eski crm.* tozalash, enqueue_ops_alerts crm.* dead skip
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws uuid := gen_random_uuid();
  v_cnt int;
  v_dead_crm_id bigint;
  v_dead_tg_id bigint;
begin
  if public.schema_version() < 23 then
    raise exception 'SMOKE_M29_FAIL: schema_version() >= 23 kutilgan';
  end if;

  if has_function_privilege('anon', 'public.enqueue_ops_alerts(int)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_ops_alerts(int)', 'EXECUTE') then
    raise exception 'SMOKE_M29_FAIL: enqueue_ops_alerts anon/authenticated uchun ochiq';
  end if;

  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values (v_ws, 'M29', 'm29-' || substr(v_ws::text, 1, 8), -10029001);

  -- 1) crm_webhook provider ruxsat etilgan
  insert into public.integrations (workspace_id, provider, status, config)
  values (v_ws, 'crm_webhook', 'connected', '{"url":"https://crm.example/hook"}'::jsonb);

  -- 2) platform_settings ops_chat_id borligini ta'minlaymiz
  insert into public.platform_settings (id, ops_chat_id)
  values (1, -10099929)
  on conflict (id) do update set ops_chat_id = -10099929;

  -- 3) crm.* dead -> ops_alert yaratilmaydi; telegram.send dead -> yaratiladi
  insert into public.outbox (workspace_id, topic, payload, dedupe_key, status, attempts)
  values (v_ws, 'crm.update', '{"kind":"test"}'::jsonb, 'crm:dead:' || v_ws::text, 'dead', 5)
  returning id into v_dead_crm_id;

  insert into public.outbox (workspace_id, topic, payload, dedupe_key, status, attempts)
  values (v_ws, 'telegram.send', '{"kind":"test"}'::jsonb, 'tg:dead:' || v_ws::text, 'dead', 5)
  returning id into v_dead_tg_id;

  perform public.enqueue_ops_alerts(50);

  select count(*) into v_cnt
  from public.outbox
  where dedupe_key = 'ops:dead:' || v_dead_crm_id::text;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M29_FAIL: crm.* dead uchun ops_alert yaratildi';
  end if;

  select count(*) into v_cnt
  from public.outbox
  where dedupe_key = 'ops:dead:' || v_dead_tg_id::text;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M29_FAIL: telegram.send dead uchun ops_alert yaratilmadi';
  end if;
end $$;

rollback;
