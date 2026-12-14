-- M15 SQL smoke test: platform_settings, ops_alert_connect, telegram_connect teskari tekshiruvi, enqueue_ops_alerts
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws1 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_lead record;
  v_o_lost uuid;
  v_o_dead uuid;
  v_o_slow uuid;
  v_o_old uuid;
  v_o_extra1 uuid;
  v_o_extra2 uuid;
  v_o_extra3 uuid;
  v_ops_chat bigint := -100999888777;
  v_ws_chat bigint := -100111222333;
  v_res record;
  v_cnt int;
  v_pm jsonb;
  v_payloads text;
begin
  -- Oldingi smoke testlardan qolgan yozuvlarni 24 soatlik oynadan chiqarish (tranzaksiya oxirida rollback)
  update public.orders set created_at = now() - interval '48 hours' where created_at >= now() - interval '48 hours';
  update public.outbox set created_at = now() - interval '48 hours', updated_at = now() - interval '48 hours', status = 'done' where status = 'dead' or created_at >= now() - interval '48 hours';

  -- 1) platform_settings: anon/authenticated o'qiy olmaydi, 2-qator qo'shib bo'lmaydi
  if has_table_privilege('anon', 'public.platform_settings', 'SELECT')
     or has_table_privilege('authenticated', 'public.platform_settings', 'SELECT') then
    raise exception 'SMOKE_M15_FAIL: anon/authenticated platform_settings ni o''qiy oladi';
  end if;

  begin
    insert into public.platform_settings (id) values (2);
    raise exception 'SMOKE_M15_FAIL: platform_settings da id=2 qo''shilmasligi kerak';
  exception when check_violation then null;
  end;

  -- 2) Workspace seed
  insert into public.workspaces (id, name, slug, telegram_connect_code)
  values (v_ws1, 'M15 Shop', 'm15-shop-' || substr(v_ws1::text, 1, 8), 'ws_code_' || substr(v_ws1::text, 1, 8));
  insert into public.products (id, workspace_id, name) values (v_prod1, v_ws1, 'M15 Prod');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun1, v_ws1, v_prod1, 'm15-fun-' || substr(v_ws1::text, 1, 8), 'active', 10000000, 0);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off1, v_ws1, v_fun1, '1 dona', 1, 10000000, true, 0);

  -- 3) enqueue_ops_alerts: ops_chat_id yo'q -> 0
  update public.platform_settings set ops_chat_id = null, ops_connect_code = null, ops_connect_code_expires_at = null where id = 1;
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M15_FAIL: ops_chat_id yo''q paytda 0 qaytishi kerak, keldi %', v_cnt;
  end if;

  -- 4) ops_alert_connect: noto'g'ri kod, eskirgan kod, to'g'ri kod, takroriy update_id
  update public.platform_settings
  set ops_connect_code = 'expired_code_1234', ops_connect_code_expires_at = now() - interval '1 minute'
  where id = 1;
  select * into v_res from public.ops_alert_connect('expired_code_1234', v_ops_chat, 910001);
  if v_res.changed then
    raise exception 'SMOKE_M15_FAIL: eskirgan kod ulamasligi kerak';
  end if;

  update public.platform_settings
  set ops_connect_code = 'valid_ops_code_1234', ops_connect_code_expires_at = now() + interval '15 minutes'
  where id = 1;
  select * into v_res from public.ops_alert_connect('wrong_code', v_ops_chat, 910002);
  if v_res.changed then
    raise exception 'SMOKE_M15_FAIL: noto''g''ri kod ulamasligi kerak';
  end if;

  select * into v_res from public.ops_alert_connect('valid_ops_code_1234', v_ops_chat, 910003);
  if not v_res.changed then
    raise exception 'SMOKE_M15_FAIL: to''g''ri ops kodi ulanmadi';
  end if;

  -- Takroriy update_id -> duplicate
  select * into v_res from public.ops_alert_connect('valid_ops_code_1234', v_ops_chat, 910003);
  if not v_res.duplicate then
    raise exception 'SMOKE_M15_FAIL: takroriy update_id duplicate=true bo''lishi kerak';
  end if;

  -- 5) Teskari chat tekshiruvi: workspace telegram_connect ops_chat_id bilan rad etiladi
  select * into v_res from public.telegram_connect('ws_code_' || substr(v_ws1::text, 1, 8), v_ops_chat, 910004);
  if v_res.changed or not v_res.already_connected then
    raise exception 'SMOKE_M15_FAIL: ops_chat_id workspace guruhi sifatida ulanmasligi kerak';
  end if;

  -- Workspace o'z chatiga ulanadi, so'ng shu chat ops_alert_connect orqali rad etiladi
  select * into v_res from public.telegram_connect('ws_code_' || substr(v_ws1::text, 1, 8), v_ws_chat, 910005);
  if not v_res.changed then
    raise exception 'SMOKE_M15_FAIL: workspace o''z chatiga ulanmadi';
  end if;

  update public.platform_settings
  set ops_connect_code = 'ops_conflict_test', ops_connect_code_expires_at = now() + interval '15 minutes'
  where id = 1;
  select * into v_res from public.ops_alert_connect('ops_conflict_test', v_ws_chat, 910006);
  if v_res.changed or not v_res.conflict_workspace then
    raise exception 'SMOKE_M15_FAIL: workspace chat_id ops guruhi sifatida ulanmasligi kerak';
  end if;

  -- 6) enqueue_ops_alerts: lost_lead, outbox_dead, abandon_slow, ops_alert dead siklsiz, 25h eski yo'q
  -- lost_lead
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m15_lost_' || v_ws1::text, 'tok_m15_lost_' || v_ws1::text, 'Maxfiy Ism', '998901234599'
  );
  v_o_lost := v_lead.order_id;
  update public.orders set created_at = now() - interval '6 minutes' where id = v_o_lost;

  -- outbox_dead (alohida buyurtmada)
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m15_dead_' || v_ws1::text, 'tok_m15_dead_' || v_ws1::text, 'Dead Ism', '998901234598'
  );
  v_o_dead := v_lead.order_id;
  update public.orders set telegram_message_id = 701 where id = v_o_dead;
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, status, attempts)
  values (v_ws1, 'telegram.edit', v_o_dead, jsonb_build_object('order_id', v_o_dead), 'tg:edit:dead:' || v_o_dead::text, 'dead', 8);

  -- abandon_slow (> 240s)
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m15_slow_' || v_ws1::text, 'tok_m15_slow_' || v_ws1::text, 'Slow Ism', '998901234597'
  );
  v_o_slow := v_lead.order_id;
  update public.orders set telegram_message_id = 702, created_at = now() - interval '15 minutes', abandoned_at = now() - interval '5 minutes', stage = 'abandoned' where id = v_o_slow;
  insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor)
  values (v_ws1, v_o_slow, 'stage', 'lead_captured', 'abandoned', 'system');
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, status, done_at)
  values (v_ws1, 'telegram.edit', v_o_slow, jsonb_build_object('order_id', v_o_slow, 'stage', 'abandoned'), 'tg:edit:slow:' || v_o_slow::text, 'done', (select created_at + interval '300 seconds' from public.orders where id = v_o_slow));

  -- ops_alert turidagi dead yozuvga ogohlantirish YO'Q (sikl bo'lmasin)
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, status, attempts)
  values (v_ws1, 'telegram.send', null, jsonb_build_object('kind', 'ops_alert', 'alert', 'lost_lead'), 'ops:dead_self:' || v_ws1::text, 'dead', 8);

  -- 25 soat oldingi muammoga ogohlantirish YO'Q
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m15_old_' || v_ws1::text, 'tok_m15_old_' || v_ws1::text, 'Old Ism', '998901234596'
  );
  v_o_old := v_lead.order_id;
  update public.orders set created_at = now() - interval '25 hours' where id = v_o_old;

  -- pilot_metrics bilan yo'qolgan lid soni mos (1 ta: v_o_lost, chunki 24h oynada)
  v_pm := public.pilot_metrics(v_ws1, now() - interval '24 hours', now() + interval '1 hour');
  if (v_pm ->> 'tg_lost')::int <> 1 then
    raise exception 'SMOKE_M15_FAIL: pilot_metrics tg_lost=1 kutilgan, keldi %', v_pm ->> 'tg_lost';
  end if;

  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 3 then
    raise exception 'SMOKE_M15_FAIL: enqueue_ops_alerts 3 ta yozuv qo''shishi kerak, keldi %', v_cnt;
  end if;

  -- Ikkinchi chaqiruv dublikat yaratmaydi
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M15_FAIL: ikkinchi chaqiruv 0 bo''lishi kerak, keldi %', v_cnt;
  end if;

  -- Payload'da telefon va ism yo'q
  select string_agg(payload::text, ' ') into v_payloads
  from public.outbox where payload ->> 'kind' = 'ops_alert';
  if v_payloads like '%998901234599%' or v_payloads like '%Maxfiy Ism%' then
    raise exception 'SMOKE_M15_FAIL: ops_alert payload da shaxsiy ma''lumot bor';
  end if;

  -- 7) p_limit = 2 va 3 ta yangi muammo -> 2 ta yozuv + 1 ta summary
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'idemp_m15_e1_' || v_ws1::text, 'tok_m15_e1_' || v_ws1::text, 'E1', '998901234591');
  v_o_extra1 := v_lead.order_id;
  update public.orders set created_at = now() - interval '7 minutes' where id = v_o_extra1;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'idemp_m15_e2_' || v_ws1::text, 'tok_m15_e2_' || v_ws1::text, 'E2', '998901234592');
  v_o_extra2 := v_lead.order_id;
  update public.orders set created_at = now() - interval '8 minutes' where id = v_o_extra2;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'idemp_m15_e3_' || v_ws1::text, 'tok_m15_e3_' || v_ws1::text, 'E3', '998901234593');
  v_o_extra3 := v_lead.order_id;
  update public.orders set created_at = now() - interval '9 minutes' where id = v_o_extra3;

  select public.enqueue_ops_alerts(2) into v_cnt;
  if v_cnt <> 2 then
    raise exception 'SMOKE_M15_FAIL: p_limit=2 da 2 ta yozuv qo''shilishi kerak, keldi %', v_cnt;
  end if;
  if not exists (select 1 from public.outbox where payload ->> 'alert' = 'summary') then
    raise exception 'SMOKE_M15_FAIL: summary yozuvi qo''shilmadi';
  end if;

  -- 8) anon va authenticated EXECUTE = false
  if has_function_privilege('anon', 'public.is_order_tg_lost(bigint,timestamptz,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.is_order_tg_lost(bigint,timestamptz,text)', 'EXECUTE') then
    raise exception 'SMOKE_M15_FAIL: anon/authenticated is_order_tg_lost ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.ops_alert_connect(text,bigint,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.ops_alert_connect(text,bigint,bigint)', 'EXECUTE') then
    raise exception 'SMOKE_M15_FAIL: anon/authenticated ops_alert_connect ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.enqueue_ops_alerts(int)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_ops_alerts(int)', 'EXECUTE') then
    raise exception 'SMOKE_M15_FAIL: anon/authenticated enqueue_ops_alerts ni chaqira oladi';
  end if;
end $$;
rollback;
