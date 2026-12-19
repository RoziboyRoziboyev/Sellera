-- M22 SQL smoke test: m22_hygiene_limits, run_data_retention, db_size_report,
-- erase_customer_data, va enqueue_ops_alerts (db_size_high / retention_stale).
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_orig_applied_at timestamptz;
  v_orig_ops_chat_id bigint;
  v_now timestamptz := now();
  v_ws1 uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_prod2 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_fun2 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_off2 uuid := gen_random_uuid();
  v_lead record;
  v_o_44_del uuid;
  v_o_46_del uuid;
  v_o_46_new uuid;
  v_o_46_ship uuid;
  v_o_181_ship uuid;
  v_o_open uuid;
  v_o_c1_w1 uuid;
  v_o_c1_w2 uuid;
  v_o_c2_w1 uuid;
  v_c1_w1 uuid;
  v_c1_w2 uuid;
  v_c2_w1 uuid;
  v_updated_at_orig timestamptz;
  v_updated_at_after timestamptz;
  v_res jsonb;
  v_lim record;
  v_cnt int;
  v_ops_chat bigint := -10022999;
  v_today text := to_char(now() at time zone 'Asia/Tashkent', 'YYYY-MM-DD');
  v_payload jsonb;
  v_audit_text text;
  v_crm_outbox_id bigint;
  v_tg_outbox_id bigint;
begin
  select sm.applied_at into v_orig_applied_at
  from public.schema_migrations sm
  where sm.version = 18;

  select ps.ops_chat_id into v_orig_ops_chat_id
  from public.platform_settings ps
  where ps.id = 1;

  -- 1) schema_version() >= 18 va schema_migrations da 18
  if public.schema_version() < 18 then
    raise exception 'SMOKE_M22_FAIL: schema_version() >= 18 kutilgan, keldi %', public.schema_version();
  end if;
  if v_orig_applied_at is null then
    raise exception 'SMOKE_M22_FAIL: schema_migrations da version=18 topilmadi';
  end if;

  -- 2) anon/authenticated huquqlari = false
  if has_function_privilege('anon', 'public.m22_hygiene_limits()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.m22_hygiene_limits()', 'EXECUTE')
     or has_function_privilege('anon', 'public.run_data_retention(timestamptz,boolean)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.run_data_retention(timestamptz,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.db_size_report()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.db_size_report()', 'EXECUTE')
     or has_function_privilege('anon', 'public.erase_customer_data(text,text,boolean)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.erase_customer_data(text,text,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.enqueue_ops_alerts(int)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_ops_alerts(int)', 'EXECUTE') then
    raise exception 'SMOKE_M22_FAIL: anon/authenticated M22 funksiyalarini chaqira oladi';
  end if;

  -- 3) m22_hygiene_limits() aniq qiymatlari
  select * into v_lim from public.m22_hygiene_limits();
  if v_lim.order_tech_days <> 45
     or v_lim.order_tech_max_days <> 180
     or v_lim.webhook_telegram_days <> 30
     or v_lim.webhook_atmos_days <> 365
     or v_lim.webhook_other_days <> 90
     or v_lim.visits_days <> 400
     or v_lim.batch_size <> 5000
     or v_lim.db_warn_mb <> 400
     or v_lim.retention_stale_hours <> 36 then
    raise exception 'SMOKE_M22_FAIL: m22_hygiene_limits noto''g''ri: %', v_lim;
  end if;

  -- Izolyatsiya (tranzaksiya oxirida rollback)
  delete from public.payments;
  delete from public.capi_events;
  delete from public.order_events;
  delete from public.outbox;
  delete from public.orders;
  delete from public.webhook_logs;
  delete from public.visits;
  delete from public.admin_audit_log;
  delete from public.ops_heartbeats;

  update public.platform_settings
  set ops_chat_id = v_ops_chat,
      retention_last_run_at = null,
      retention_last_result = null
  where id = 1;

  -- M21 stale alertlari aralashmasligi uchun yaqin heartbeat
  perform public.record_ops_heartbeat('db_backup', 'success', 92001, v_now);
  perform public.record_ops_heartbeat('db_restore_drill', 'success', 92002, v_now);

  -- Test workspace/product/funnel/offer
  insert into public.workspaces (id, name, slug) values
    (v_ws1, 'M22 Shop 1', 'm22-s1-' || substr(v_ws1::text, 1, 8)),
    (v_ws2, 'M22 Shop 2', 'm22-s2-' || substr(v_ws2::text, 1, 8));
  insert into public.products (id, workspace_id, name) values
    (v_prod1, v_ws1, 'M22 Prod 1'),
    (v_prod2, v_ws2, 'M22 Prod 2');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin) values
    (v_fun1, v_ws1, v_prod1, 'm22-f1-' || substr(v_fun1::text, 1, 8), 'active', 15000000, 0),
    (v_fun2, v_ws2, v_prod2, 'm22-f2-' || substr(v_fun2::text, 1, 8), 'active', 15000000, 0);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort) values
    (v_off1, v_ws1, v_fun1, '1 dona', 1, 15000000, true, 0),
    (v_off2, v_ws2, v_fun2, '1 dona', 1, 15000000, true, 0);

  -- 4) run_data_retention: orders (44d del, 46d del, 46d new/abandoned, 46d shipped, 181d shipped)
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_r1', 'm22_t1', 'Ret 1', '998901110001');
  v_o_44_del := v_lead.order_id;
  update public.orders set created_at = v_now - interval '44 days', fulfillment_status = 'delivered',
    client_ip = '1.2.3.4'::inet, user_agent = 'UA', fbclid = 'fb1', fbc = 'fbc1', fbp = 'fbp1', landing_url = 'https://sellera.uz/shop/x', utm_source = 'ig'
  where id = v_o_44_del;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_r2', 'm22_t2', 'Ret 2', '998901110002');
  v_o_46_del := v_lead.order_id;
  v_updated_at_orig := v_now - interval '10 days';
  update public.orders set created_at = v_now - interval '46 days', updated_at = v_updated_at_orig, fulfillment_status = 'delivered',
    client_ip = '1.2.3.4'::inet, user_agent = 'UA', fbclid = 'fb2', fbc = 'fbc2', fbp = 'fbp2', landing_url = 'https://sellera.uz/shop/x', utm_source = 'fb'
  where id = v_o_46_del;

  -- 46 kunlik 'new' (abandoned) -> texnik maydonlar tozalanishi SHART
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_r3', 'm22_t3', 'Ret 3', '998901110003');
  v_o_46_new := v_lead.order_id;
  update public.orders set created_at = v_now - interval '46 days', stage = 'abandoned', fulfillment_status = 'new',
    client_ip = '1.2.3.4'::inet, user_agent = 'UA', fbclid = 'fb3', fbc = 'fbc3', fbp = 'fbp3', landing_url = 'https://sellera.uz/shop/x', utm_source = 'ig_ab'
  where id = v_o_46_new;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_r4', 'm22_t4', 'Ret 4', '998901110004');
  v_o_46_ship := v_lead.order_id;
  update public.orders set created_at = v_now - interval '46 days', fulfillment_status = 'shipped',
    client_ip = '1.2.3.4'::inet, user_agent = 'UA', fbclid = 'fb4', fbc = 'fbc4', fbp = 'fbp4', landing_url = 'https://sellera.uz/shop/x'
  where id = v_o_46_ship;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_r5', 'm22_t5', 'Ret 5', '998901110005');
  v_o_181_ship := v_lead.order_id;
  update public.orders set created_at = v_now - interval '181 days', fulfillment_status = 'shipped',
    client_ip = '1.2.3.4'::inet, user_agent = 'UA', fbclid = 'fb5', fbc = 'fbc5', fbp = 'fbp5', landing_url = 'https://sellera.uz/shop/x'
  where id = v_o_181_ship;

  -- webhook_logs: telegram 29/31, atmos 364/366, other 89/91
  insert into public.webhook_logs (provider, body, received_at) values
    ('telegram', '{}'::jsonb, v_now - interval '29 days'),
    ('telegram', '{}'::jsonb, v_now - interval '31 days'),
    ('atmos', '{}'::jsonb, v_now - interval '364 days'),
    ('atmos', '{}'::jsonb, v_now - interval '366 days'),
    ('other_p', '{}'::jsonb, v_now - interval '89 days'),
    ('other_p', '{}'::jsonb, v_now - interval '91 days');

  -- visits: 399 / 401
  insert into public.visits (workspace_id, funnel_id, visitor_id, created_at) values
    (v_ws1, v_fun1, 'v-399', v_now - interval '399 days'),
    (v_ws1, v_fun1, 'v-401', v_now - interval '401 days');

  -- Dry run: hech narsa o'zgarmaydi
  v_res := public.run_data_retention(v_now, true);
  if (v_res ->> 'orders_scrubbed')::int <> 3
     or (v_res ->> 'webhook_logs_deleted')::int <> 3
     or (v_res ->> 'visits_deleted')::int <> 1
     or (v_res ->> 'dry_run')::boolean is not true then
    raise exception 'SMOKE_M22_FAIL: dry_run natija noto''g''ri: %', v_res;
  end if;
  if exists (select 1 from public.platform_settings where id = 1 and retention_last_run_at is not null) then
    raise exception 'SMOKE_M22_FAIL: dry_run platform_settings ni yozmasligi kerak';
  end if;
  if (select count(*) from public.webhook_logs) <> 6 or (select count(*) from public.visits) <> 2 then
    raise exception 'SMOKE_M22_FAIL: dry_run qatorlarni o''chirmasligi kerak';
  end if;

  -- Real run
  v_res := public.run_data_retention(v_now, false);
  if (v_res ->> 'orders_scrubbed')::int <> 3
     or (v_res ->> 'webhook_logs_deleted')::int <> 3
     or (v_res ->> 'visits_deleted')::int <> 1
     or (v_res ->> 'dry_run')::boolean is not false then
    raise exception 'SMOKE_M22_FAIL: real run natija noto''g''ri: %', v_res;
  end if;

  -- 44d del va 46d shipped tegilmagan
  if (select client_ip from public.orders where id = v_o_44_del) is null
     or (select client_ip from public.orders where id = v_o_46_ship) is null then
    raise exception 'SMOKE_M22_FAIL: 44d delivered yoki 46d shipped tozalanmasligi kerak';
  end if;

  -- 46d del (utm_source + updated_at saqlanadi), 46d new (abandoned), 181d shipped tozalanadi
  select updated_at into v_updated_at_after from public.orders where id = v_o_46_del;
  if v_updated_at_after <> v_updated_at_orig then
    raise exception 'SMOKE_M22_FAIL: retention updated_at ni o''zgartirmasligi kerak';
  end if;
  if (select client_ip from public.orders where id = v_o_46_del) is not null
     or (select utm_source from public.orders where id = v_o_46_del) <> 'fb'
     or (select client_ip from public.orders where id = v_o_46_new) is not null
     or (select utm_source from public.orders where id = v_o_46_new) <> 'ig_ab'
     or (select client_ip from public.orders where id = v_o_181_ship) is not null then
    raise exception 'SMOKE_M22_FAIL: 46d del/new yoki 181d shipped noto''g''ri tozalandi';
  end if;

  -- Qolgan webhook_logs va visits soni
  if (select count(*) from public.webhook_logs) <> 3 or (select count(*) from public.visits) <> 1 then
    raise exception 'SMOKE_M22_FAIL: webhook_logs/visits kutilgan qoldiq noto''g''ri';
  end if;

  -- Idempotent 2-chaqiruv -> hammasi 0
  v_res := public.run_data_retention(v_now, false);
  if (v_res ->> 'orders_scrubbed')::int <> 0
     or (v_res ->> 'webhook_logs_deleted')::int <> 0
     or (v_res ->> 'visits_deleted')::int <> 0 then
    raise exception 'SMOKE_M22_FAIL: ikkinchi run_data_retention 0 bo''lishi kerak: %', v_res;
  end if;

  -- batch_size = 5000 sinovi (m22_hygiene_limits() ni o'zgartirmasdan)
  insert into public.visits (workspace_id, funnel_id, visitor_id, created_at)
  select v_ws1, v_fun1, 'b-' || g::text, v_now - interval '401 days'
  from generate_series(1, 5005) g;

  v_res := public.run_data_retention(v_now, false);
  if (v_res ->> 'visits_deleted')::int <> 5000 then
    raise exception 'SMOKE_M22_FAIL: birinchi batch 5000 bo''lishi kerak, keldi %', v_res;
  end if;
  v_res := public.run_data_retention(v_now, false);
  if (v_res ->> 'visits_deleted')::int <> 5 then
    raise exception 'SMOKE_M22_FAIL: ikkinchi batch 5 bo''lishi kerak, keldi %', v_res;
  end if;
  v_res := public.run_data_retention(v_now, false);
  if (v_res ->> 'visits_deleted')::int <> 0 then
    raise exception 'SMOKE_M22_FAIL: uchinchi batch 0 bo''lishi kerak, keldi %', v_res;
  end if;

  -- 5) db_size_report()
  v_res := public.db_size_report();
  if coalesce((v_res ->> 'database_bytes')::bigint, 0) <= 0
     or jsonb_typeof(v_res -> 'tables') <> 'array'
     or jsonb_array_length(v_res -> 'tables') > 8 then
    raise exception 'SMOKE_M22_FAIL: db_size_report noto''g''ri: %', v_res;
  end if;

  -- 6) erase_customer_data
  -- Noto'g'ri telefon -> 22023
  begin
    perform public.erase_customer_data('12345', 'admin@sellera.uz', true);
    raise exception 'SMOKE_M22_FAIL: noto''g''ri telefon rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.erase_customer_data('+998901234567', 'admin@sellera.uz', true);
    raise exception 'SMOKE_M22_FAIL: plyusli telefon rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform public.erase_customer_data(null, 'admin@sellera.uz', true);
    raise exception 'SMOKE_M22_FAIL: null telefon rad etilishi kerak';
  exception when sqlstate '22023' then null;
  end;

  -- Topilmagan telefon -> hammasi 0
  v_res := public.erase_customer_data('998909998877', 'admin@sellera.uz', false);
  if (v_res ->> 'blocked')::boolean is not false
     or (v_res ->> 'orders')::int <> 0
     or (v_res ->> 'customers')::int <> 0
     or (v_res ->> 'workspaces')::int <> 0 then
    raise exception 'SMOKE_M22_FAIL: topilmagan telefon 0 qaytishi kerak: %', v_res;
  end if;

  -- confirmed buyurtmasi bor mijoz -> blocked
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_e_open', 'm22_et_open', 'Open Mijoz', '998902220001');
  v_o_open := v_lead.order_id;
  update public.orders set fulfillment_status = 'confirmed' where id = v_o_open;
  v_res := public.erase_customer_data('998902220001', 'admin@sellera.uz', false);
  if (v_res ->> 'blocked')::boolean is not true or (v_res ->> 'open_orders')::int <> 1 then
    raise exception 'SMOKE_M22_FAIL: confirmed buyurtma blocked bo''lishi kerak: %', v_res;
  end if;
  if (select customer_phone from public.orders where id = v_o_open) <> '998902220001' then
    raise exception 'SMOKE_M22_FAIL: blocked buyurtma o''zgarmasligi kerak';
  end if;

  -- Ikki xil xaridor bitta ws1 da; 1-xaridor ws2 da ham bor
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_c1_w1', 'm22_tc1_w1', 'Maxfiy Ali', '998903330001');
  v_o_c1_w1 := v_lead.order_id;
  update public.orders set fulfillment_status = 'delivered', region = 'Toshkent', district = 'Chilonzor', address = 'Kocha 1', customer_comment = 'Izoh 1' where id = v_o_c1_w1;
  select customer_id into v_c1_w1 from public.orders where id = v_o_c1_w1;

  select * into v_lead from public.create_lead_order(v_ws2, v_fun2, v_off2, 'm22_c1_w2', 'm22_tc1_w2', 'Maxfiy Ali', '998903330001');
  v_o_c1_w2 := v_lead.order_id;
  update public.orders set fulfillment_status = 'cancelled', region = 'Samarqand', district = 'Urgut' where id = v_o_c1_w2;
  select customer_id into v_c1_w2 from public.orders where id = v_o_c1_w2;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm22_c2_w1', 'm22_tc2_w1', 'Ikkinchi Vali', '998903330002');
  v_o_c2_w1 := v_lead.order_id;
  update public.orders set fulfillment_status = 'delivered' where id = v_o_c2_w1;
  select customer_id into v_c2_w1 from public.orders where id = v_o_c2_w1;

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, status)
  values (v_ws1, 'crm.upsert', v_o_c1_w1, jsonb_build_object('order_id', v_o_c1_w1), 'crm:up:' || v_o_c1_w1::text, 'pending')
  returning id into v_crm_outbox_id;

  select id into v_tg_outbox_id from public.outbox where dedupe_key = 'tg:new:' || v_o_c1_w1::text;

  -- Dry-run
  v_res := public.erase_customer_data('998903330001', 'admin@sellera.uz', true);
  if (v_res ->> 'blocked')::boolean is not false
     or (v_res ->> 'orders')::int <> 2
     or (v_res ->> 'customers')::int <> 2
     or (v_res ->> 'workspaces')::int <> 2 then
    raise exception 'SMOKE_M22_FAIL: erase dry_run noto''g''ri: %', v_res;
  end if;
  if (select customer_phone from public.orders where id = v_o_c1_w1) <> '998903330001' then
    raise exception 'SMOKE_M22_FAIL: erase dry_run ma''lumotni o''zgartirmasligi kerak';
  end if;

  -- Real erase: 1-xaridor
  v_res := public.erase_customer_data('998903330001', 'admin@sellera.uz', false);
  if (v_res ->> 'blocked')::boolean is not false
     or (v_res ->> 'orders')::int <> 2
     or (v_res ->> 'customers')::int <> 2
     or (v_res ->> 'workspaces')::int <> 2 then
    raise exception 'SMOKE_M22_FAIL: erase real noto''g''ri: %', v_res;
  end if;

  if (select customer_name from public.orders where id = v_o_c1_w1) <> 'O''chirilgan mijoz'
     or (select customer_phone from public.orders where id = v_o_c1_w1) <> '000000000000'
     or (select address from public.orders where id = v_o_c1_w1) is not null
     or (select region from public.orders where id = v_o_c1_w1) <> 'Toshkent'
     or (select district from public.orders where id = v_o_c1_w1) <> 'Chilonzor'
     or (select phone from public.customers where id = v_c1_w1) <> 'erased:' || v_c1_w1::text
     or (select phone from public.customers where id = v_c1_w2) <> 'erased:' || v_c1_w2::text then
    raise exception 'SMOKE_M22_FAIL: erase maydonlari noto''g''ri';
  end if;

  -- crm.* pending -> dead (last_error='erased'), telegram.send tegilmaydi
  if (select status from public.outbox where id = v_crm_outbox_id) <> 'dead'
     or (select last_error from public.outbox where id = v_crm_outbox_id) <> 'erased' then
    raise exception 'SMOKE_M22_FAIL: crm.* outbox dead/erased bo''lishi kerak';
  end if;
  if v_tg_outbox_id is not null and (select status from public.outbox where id = v_tg_outbox_id) <> 'pending' then
    raise exception 'SMOKE_M22_FAIL: telegram.send outbox o''zgarmasligi kerak';
  end if;

  -- Audit: 2 ta yozuv (har workspace uchun 1), telefon/ism YO'Q
  select count(*) into v_cnt from public.admin_audit_log where action = 'customer_erase';
  if v_cnt <> 2 then
    raise exception 'SMOKE_M22_FAIL: 2 ta customer_erase audit bo''lishi kerak, keldi %', v_cnt;
  end if;
  select string_agg(coalesce(before::text, '') || ' ' || coalesce(after::text, ''), ' ')
  into v_audit_text from public.admin_audit_log where action = 'customer_erase';
  if v_audit_text like '%998903330001%' or v_audit_text like '%Maxfiy Ali%' then
    raise exception 'SMOKE_M22_FAIL: audit da telefon yoki ism bor: %', v_audit_text;
  end if;

  -- Real erase: xuddi shu workspace'da 2-xaridor (unique xato bo'lmasligi shart!)
  v_res := public.erase_customer_data('998903330002', 'admin@sellera.uz', false);
  if (v_res ->> 'orders')::int <> 1
     or (select phone from public.customers where id = v_c2_w1) <> 'erased:' || v_c2_w1::text then
    raise exception 'SMOKE_M22_FAIL: 2-xaridor anonimlashtirish xato berdi: %', v_res;
  end if;

  -- Takror chaqiruv -> 0
  v_res := public.erase_customer_data('998903330001', 'admin@sellera.uz', false);
  if (v_res ->> 'orders')::int <> 0 or (v_res ->> 'customers')::int <> 0 then
    raise exception 'SMOKE_M22_FAIL: takror erase 0 bo''lishi kerak: %', v_res;
  end if;

  -- 7) enqueue_ops_alerts: retention_stale (ops_chat_id + v_ws1 mavjud)
  delete from public.outbox;
  update public.orders set created_at = v_now - interval '48 hours' where created_at >= v_now - interval '48 hours';
  update public.platform_settings set ops_chat_id = v_ops_chat, retention_last_run_at = null where id = 1;

  update public.schema_migrations set applied_at = v_now - interval '35 hours' where version = 18;
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M22_FAIL: retention applied_at 35h -> 0 bo''lishi kerak, keldi %', v_cnt;
  end if;

  update public.schema_migrations set applied_at = v_now - interval '37 hours' where version = 18;
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M22_FAIL: retention applied_at 37h -> 1 (retention_stale), keldi %', v_cnt;
  end if;
  select payload into v_payload from public.outbox where dedupe_key = 'ops:retention_stale:' || v_today;
  if v_payload ->> 'alert' <> 'retention_stale' or (v_payload ->> 'hours_since')::int < 37 then
    raise exception 'SMOKE_M22_FAIL: retention_stale payload noto''g''ri: %', v_payload;
  end if;

  -- Dedupe: 2-chaqiruv 0
  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M22_FAIL: retention_stale dedupe ishlamadi, keldi %', v_cnt;
  end if;

  -- Asl holatni tayyorlash (db_size_high savepoint sinovi uchun ham ops_chat_id + ws1 qoladi)
  update public.platform_settings set retention_last_run_at = v_now where id = 1;
  update public.schema_migrations set applied_at = v_orig_applied_at where version = 18;
end $$;

-- 8) db_size_high dedupe sinovi (savepoint ichida db_warn_mb = 1 bilan; ops_chat_id va workspace mavjud)
savepoint sp_db_size;
create or replace function public.m22_hygiene_limits()
returns table (
  order_tech_days int,
  order_tech_max_days int,
  webhook_telegram_days int,
  webhook_atmos_days int,
  webhook_other_days int,
  visits_days int,
  batch_size int,
  db_warn_mb int,
  retention_stale_hours int
)
language sql
immutable
set search_path = public
as $$
  select 45, 180, 30, 365, 90, 400, 5000, 1, 36;
$$;

do $$
declare
  v_cnt int;
  v_today text := to_char(now() at time zone 'Asia/Tashkent', 'YYYY-MM-DD');
  v_payload jsonb;
begin
  if (select ops_chat_id from public.platform_settings where id = 1) is null
     or not exists (select 1 from public.workspaces) then
    raise exception 'SMOKE_M22_FAIL: db_size_high testida ops_chat_id va workspace bo''lishi shart';
  end if;

  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M22_FAIL: db_size_high (warn=1 MB) 1 ta alert qo''shishi kerak, keldi %', v_cnt;
  end if;
  select payload into v_payload from public.outbox where dedupe_key = 'ops:db_size_high:' || v_today;
  if v_payload ->> 'alert' <> 'db_size_high'
     or (v_payload ->> 'warn_mb')::int <> 1
     or (v_payload ->> 'size_mb')::int < 1 then
    raise exception 'SMOKE_M22_FAIL: db_size_high payload noto''g''ri: %', v_payload;
  end if;

  select public.enqueue_ops_alerts(20) into v_cnt;
  if v_cnt <> 0 then
    raise exception 'SMOKE_M22_FAIL: db_size_high dedupe ishlamadi, keldi %', v_cnt;
  end if;
end $$;
rollback to savepoint sp_db_size;

rollback;
