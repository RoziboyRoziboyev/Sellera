-- M30 (PR-B) SQL smoke test: pochta_shipments, qulf triggeri, apply_fulfillment_action ('pochta:%'),
-- request_pochta_shipment, complete_pochta_create, fail_pochta_shipment, detach_pochta_shipment,
-- request_pochta_cancel, complete_pochta_cancel, apply_pochta_status, enqueue_stale_pochta_syncs.
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_funnel uuid := gen_random_uuid();
  v_cust uuid := gen_random_uuid();
  v_int_id uuid;
  v_secret_id uuid;
  v_o1 uuid; -- duplicate / lock / retry / ref_taken / detach / cancel
  v_o2 uuid; -- delivered without picked_up (auto_deliver = true)
  v_o3 uuid; -- stale / equal / terminal outcome conflict
  v_o4 uuid; -- sequential operator + pochta delivered
  v_o5 uuid; -- auto_deliver off + enable later
  v_o6 uuid; -- cod mismatch
  v_o7 uuid; -- partial_at
  v_o8 uuid; -- inner PRICE_MISMATCH
  v_o9 uuid; -- PAYMENT_IN_PROGRESS rollback
  v_o10 uuid; -- test shipment + is_test mismatch + test cancel while shipped
  v_o11 uuid; -- cod_tiyin % 100 != 0
  v_r record;
  v_res jsonb;
  v_cnt int;
  v_err_caught boolean;
  v_s1 uuid;
  v_s2 uuid;
  v_s3 uuid;
  v_s4 uuid;
  v_s5 uuid;
  v_s6 uuid;
  v_s7 uuid;
  v_s8 uuid;
  v_s9 uuid;
  v_s10 uuid;
  v_ref1 text;
  v_ref2 text;
  v_ref3 text;
  v_sync_ts timestamptz;
  v_payload jsonb;
begin
  if public.schema_version() < 25 then
    raise exception 'SMOKE_M30B_FAIL: schema_version() >= 25 kutilgan';
  end if;

  -- 1) Huquqlar: pochta_shipments va barcha yangi funksiyalar anon/authenticated ga yopiq
  if has_table_privilege('anon', 'public.pochta_shipments', 'SELECT')
     or has_table_privilege('anon', 'public.pochta_shipments', 'INSERT')
     or has_table_privilege('anon', 'public.pochta_shipments', 'UPDATE')
     or has_table_privilege('anon', 'public.pochta_shipments', 'DELETE')
     or has_table_privilege('authenticated', 'public.pochta_shipments', 'SELECT')
     or has_table_privilege('authenticated', 'public.pochta_shipments', 'INSERT')
     or has_table_privilege('authenticated', 'public.pochta_shipments', 'UPDATE')
     or has_table_privilege('authenticated', 'public.pochta_shipments', 'DELETE') then
    raise exception 'SMOKE_M30B_FAIL: pochta_shipments anon/authenticated uchun ochiq';
  end if;

  if has_function_privilege('anon', 'public.guard_orders_active_pochta_shipment()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.guard_orders_active_pochta_shipment()', 'EXECUTE')
     or has_function_privilege('anon', 'public.apply_fulfillment_action(uuid,uuid,text,text,bigint,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.apply_fulfillment_action(uuid,uuid,text,text,bigint,bigint)', 'EXECUTE')
     or has_function_privilege('anon', 'public.enqueue_pochta_ops_alert(uuid,uuid,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_pochta_ops_alert(uuid,uuid,text,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.request_pochta_shipment(uuid,uuid,int,text,text,text,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.request_pochta_shipment(uuid,uuid,int,text,text,text,bigint)', 'EXECUTE')
     or has_function_privilege('anon', 'public.complete_pochta_create(uuid,uuid,text,text,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.complete_pochta_create(uuid,uuid,text,text,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.fail_pochta_shipment(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fail_pochta_shipment(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.detach_pochta_shipment(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.detach_pochta_shipment(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.request_pochta_cancel(uuid,uuid,text,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.request_pochta_cancel(uuid,uuid,text,bigint)', 'EXECUTE')
     or has_function_privilege('anon', 'public.complete_pochta_cancel(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.complete_pochta_cancel(uuid,uuid,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.apply_pochta_status(uuid,uuid,text,boolean,timestamptz,bigint,timestamptz,int,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.apply_pochta_status(uuid,uuid,text,boolean,timestamptz,bigint,timestamptz,int,text)', 'EXECUTE')
     or has_function_privilege('anon', 'public.enqueue_stale_pochta_syncs(int)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_stale_pochta_syncs(int)', 'EXECUTE') then
    raise exception 'SMOKE_M30B_FAIL: M30B RPC/trigger funksiyalari anon/authenticated uchun ochiq';
  end if;

  -- Fixtures
  insert into public.pochta_districts (id, region_id, region_name, name_uz, active, synced_at)
  values (99012, 1, 'Toshkent shahri', 'Chilonzor tumani', true, now())
  on conflict (id) do update set active = true;

  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values (v_ws, 'M30B', 'm30b-' || substr(v_ws::text, 1, 8), -10030002);

  insert into public.products (id, workspace_id, name)
  values (v_prod, v_ws, 'M30B Mahsulot');

  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_funnel, v_ws, v_prod, 'm30b-f-' || substr(v_ws::text, 1, 8), 'active', 15000000, 0);

  insert into public.customers (id, workspace_id, phone, name)
  values (v_cust, v_ws, '998901230030', 'Ali Valiyev');

  v_secret_id := public.app_create_secret('oson_pochta:' || v_ws::text || ':smoke', '{"api_key":"op_live_smoke12345","webhook_secret":"wh_smoke"}');

  insert into public.integrations (workspace_id, provider, status, secret_id, config)
  values (
    v_ws,
    'oson_pochta',
    'connected',
    v_secret_id,
    jsonb_build_object(
      'unit_weight_g', 500,
      'test_mode', false,
      'auto_deliver', true,
      'has_api_key', true,
      'has_webhook_secret', true,
      'key_version', 'kv-m30b',
      'key_verified_at', '2026-12-22T10:00:00Z'
    )
  )
  returning id into v_int_id;

  -- Helper buyurtmalar
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 2,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o1;

  -- Fix #6: STALE_ORDER agar expected region/district mos kelmasa
  v_err_caught := false;
  begin
    perform * from public.request_pochta_shipment(
      v_ws, v_o1, 99012, 'Toshkent shahri', 'Yunusobod tumani', 'telegram:Op', null
    );
  exception when others then
    v_err_caught := sqlerrm like '%STALE_ORDER%';
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: STALE_ORDER chiqmadi';
  end if;

  -- Criterion 2: birinchi so'rov va takroriy so'rov (already_open = true)
  select * into v_r from public.request_pochta_shipment(
    v_ws, v_o1, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', 80001
  );
  if not v_r.changed or v_r.already_open or v_r.attempt_no <> 1 or v_r.seq <> 1 then
    raise exception 'SMOKE_M30B_FAIL: birinchi request_pochta_shipment noto''g''ri: %', v_r;
  end if;
  v_s1 := v_r.shipment_id;
  v_ref1 := v_r.external_ref;

  -- Fix #7: pochta.create payload da PII bo'lmasligi kerak
  select payload into v_payload from public.outbox where workspace_id = v_ws and order_id = v_o1 and topic = 'pochta.create' order by id desc limit 1;
  if v_payload ? 'receiver_name' or v_payload ? 'receiver_phone' or v_payload ? 'receiver_address' or v_payload::text like '%Ali Valiyev%' or v_payload::text like '%998901230030%' or v_payload::text like '%Qatortol%' then
    raise exception 'SMOKE_M30B_FAIL: outbox payload da PII bor: %', v_payload;
  end if;

  select * into v_r from public.request_pochta_shipment(
    v_ws, v_o1, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op2', 80002
  );
  if v_r.changed or not v_r.already_open or v_r.shipment_id <> v_s1 then
    raise exception 'SMOKE_M30B_FAIL: takroriy request_pochta_shipment already_open=true bermadi: %', v_r;
  end if;

  -- Criterion 2: qisman unique indeks ikkinchi ochiq qatorni bloklaydi
  v_err_caught := false;
  begin
    insert into public.pochta_shipments (
      workspace_id, order_id, seq, external_ref, state, district_id, weight_g, cod_tiyin, is_test
    ) values (
      v_ws, v_o1, 99, 'SEL999999', 'creating', 99012, 500, 15000000, false
    );
  exception when unique_violation then
    v_err_caught := true;
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: unique open index ikkinchi ochiq qatorni bloklamadi';
  end if;

  -- Item 1: creating va pochta_status='created' paytida ship (admin) SHIPMENT_ACTIVE beradi
  v_err_caught := false;
  begin
    perform * from public.apply_fulfillment_action(v_ws, v_o1, 'ship', 'admin:ops@sellera.uz', null, null);
  exception when others then
    v_err_caught := sqlerrm like '%SHIPMENT_ACTIVE%';
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: Item 1 creating paytida ship SHIPMENT_ACTIVE bermadi';
  end if;

  -- Criterion 9: orders qulf triggeri (creating paytida bekor qilish va manzil tahriri rad)
  v_err_caught := false;
  begin
    update public.orders set fulfillment_status = 'cancelled' where id = v_o1;
  exception when others then
    v_err_caught := sqlerrm like '%SHIPMENT_ACTIVE%';
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: SHIPMENT_ACTIVE bekor qilishni bloklamadi';
  end if;

  v_err_caught := false;
  begin
    update public.orders set address = 'Yangi manzil 5' where id = v_o1;
  exception when others then
    v_err_caught := sqlerrm like '%SHIPMENT_ACTIVE%';
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: SHIPMENT_ACTIVE manzil tahririni bloklamadi';
  end if;

  -- Fix #3: oddiy fail -> qayta urinish o'sha qator va external_ref ni ishlatadi, attempt_no + 1
  if not public.fail_pochta_shipment(v_ws, v_s1, 'no_rate') then
    raise exception 'SMOKE_M30B_FAIL: fail_pochta_shipment true qaytarmadi';
  end if;
  -- failed paytida manzil tahririga ruxsat
  update public.orders set address = 'Yangi manzil 5' where id = v_o1;

  select * into v_r from public.request_pochta_shipment(
    v_ws, v_o1, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', 80003
  );
  if v_r.shipment_id <> v_s1 or v_r.external_ref <> v_ref1 or v_r.attempt_no <> 2 or v_r.seq <> 1 then
    raise exception 'SMOKE_M30B_FAIL: oddiy retry attempt_no=2 va shu ref bo''lishi kerak edi: %', v_r;
  end if;

  -- Fix #5: ref_taken dan keyin yangi qator (seq+1, R2) ochiladi
  perform public.fail_pochta_shipment(v_ws, v_s1, 'ref_taken');
  select * into v_r from public.request_pochta_shipment(
    v_ws, v_o1, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', 80004
  );
  v_s1 := v_r.shipment_id;
  v_ref2 := v_r.external_ref;
  if v_r.seq <> 2 or v_r.attempt_no <> 1 or v_ref2 <> v_ref1 || 'R2' then
    raise exception 'SMOKE_M30B_FAIL: ref_taken dan keyin R2 ochilmadi: %', v_r;
  end if;

  -- Fix #9b: detach_pochta_shipment faqat admin:% uchun va keyingi urinish R3
  v_err_caught := false;
  begin
    perform public.detach_pochta_shipment(v_ws, v_o1, 'seller:s@example.uz');
  exception when others then
    v_err_caught := sqlerrm like '%FORBIDDEN_ACTOR%';
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: seller detach qila olmasligi kerak edi';
  end if;

  perform public.detach_pochta_shipment(v_ws, v_o1, 'admin:boss@sellera.uz');
  select * into v_r from public.request_pochta_shipment(
    v_ws, v_o1, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', 80005
  );
  v_s1 := v_r.shipment_id;
  v_ref3 := v_r.external_ref;
  if v_r.seq <> 3 or v_r.attempt_no <> 1 or v_ref3 <> v_ref1 || 'R3' then
    raise exception 'SMOKE_M30B_FAIL: detached dan keyin R3 ochilmadi: %', v_r;
  end if;

  -- Item 5: complete_pochta_create(..., 'delivered', '2026-12-22T10:10:00Z') -> pochta_status='created',
  -- remote_updated_at=null yozadi va shu tranzaksiyada pochta.sync navbatga qo'yadi
  if not public.complete_pochta_create(v_ws, v_s1, '12#144', 'http://insecure.example/x', 'delivered', '2026-12-22T10:10:00Z'::timestamptz) then
    raise exception 'SMOKE_M30B_FAIL: complete_pochta_create failed';
  end if;
  if (select pochta_status from public.pochta_shipments where id = v_s1) <> 'created'
     or (select remote_updated_at from public.pochta_shipments where id = v_s1) is not null
     or not exists (select 1 from public.outbox where order_id = v_o1 and topic = 'pochta.sync' and dedupe_key = 'pochta:sync:init:' || v_s1::text) then
    raise exception 'SMOKE_M30B_FAIL: Item 5 complete_pochta_create status/sync noto''g''ri';
  end if;
  -- http:// tracking_url saqlanmasligi kerak
  if (select tracking_url from public.pochta_shipments where id = v_s1) is not null then
    raise exception 'SMOKE_M30B_FAIL: http:// tracking_url rad etilmadi';
  end if;

  -- Item 1: active + pochta_status='created' paytida ham admin ship SHIPMENT_ACTIVE beradi
  v_err_caught := false;
  begin
    perform * from public.apply_fulfillment_action(v_ws, v_o1, 'ship', 'admin:ops@sellera.uz', null, null);
  exception when others then
    v_err_caught := sqlerrm like '%SHIPMENT_ACTIVE%';
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: Item 1 active+created paytida ship SHIPMENT_ACTIVE bermadi';
  end if;

  select * into v_r from public.request_pochta_cancel(v_ws, v_o1, 'telegram:Op', 80006);
  if not v_r.changed or v_r.already_cancelling then
    raise exception 'SMOKE_M30B_FAIL: birinchi cancel failed: %', v_r;
  end if;

  select * into v_r from public.request_pochta_cancel(v_ws, v_o1, 'telegram:Op2', 80007);
  if v_r.changed or not v_r.already_cancelling then
    raise exception 'SMOKE_M30B_FAIL: kutilayotgan pochta.cancel paytida ikkinchisi bloklanmadi: %', v_r;
  end if;

  -- 8 urinishdan keyin dead -> tugma qaytishi uchun active qoladi va outbox pending qolmaydi
  update public.outbox set status = 'dead' where workspace_id = v_ws and topic = 'pochta.cancel' and payload->>'shipment_id' = v_s1::text;
  perform public.complete_pochta_cancel(v_ws, v_s1, 'dead');
  if (select state from public.pochta_shipments where id = v_s1) <> 'active' then
    raise exception 'SMOKE_M30B_FAIL: dead cancel da state active qolmadi';
  end if;
  select count(*) into v_cnt from public.outbox where workspace_id = v_ws and order_id = v_o1 and topic = 'telegram.reply' and payload->>'text' = 'Pochta javob bermadi';
  if v_cnt <> 1 then
    raise exception 'SMOKE_M30B_FAIL: dead cancel reply yozilmadi';
  end if;

  -- event_id dedupe bilan qayta cancel so'rovi ishlashi kerak
  select * into v_r from public.request_pochta_cancel(v_ws, v_o1, 'telegram:Op', 80008);
  if not v_r.changed or v_r.already_cancelling then
    raise exception 'SMOKE_M30B_FAIL: dead dan keyin qayta cancel ishlamadi: %', v_r;
  end if;

  -- Criterion 4: delivered picked_up siz kelsa -> shipped -> delivered, 1 cash to'lov, 1 Purchase
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o2;
  select shipment_id into v_s2 from public.request_pochta_shipment(v_ws, v_o2, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s2, '12#200', 'https://osonpochta.uz/t/200', 'created', '2026-12-22T10:00:00Z'::timestamptz);

  v_res := public.apply_pochta_status(v_ws, v_s2, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 150000, null, 1, 'https://osonpochta.uz/t/200');
  if (select fulfillment_status from public.orders where id = v_o2) <> 'delivered'
     or (select payment_status from public.orders where id = v_o2) <> 'paid'
     or (select count(*) from public.payments where order_id = v_o2 and provider = 'cash') <> 1
     or (select count(*) from public.outbox where order_id = v_o2 and dedupe_key = 'capi:Purchase:' || v_o2::text) <> 1 then
    raise exception 'SMOKE_M30B_FAIL: Criterion 4 delivered->ship->delivered noto''g''ri: %', v_res;
  end if;

  -- Criterion 5 & Fix #2: eski va teng updated_at -> changed = false, lekin last_synced_at yangilanadi
  update public.pochta_shipments set last_synced_at = '2026-12-22T09:00:00Z'::timestamptz where id = v_s2;
  v_res := public.apply_pochta_status(v_ws, v_s2, 'picked_up', false, '2026-12-22T10:30:00Z'::timestamptz, 150000, null, 0, null);
  select last_synced_at into v_sync_ts from public.pochta_shipments where id = v_s2;
  if (v_res->>'changed')::boolean <> false or v_sync_ts <= '2026-12-22T09:00:00Z'::timestamptz then
    raise exception 'SMOKE_M30B_FAIL: stale timestamp tekshiruvi noto''g''ri: %, %', v_res, v_sync_ts;
  end if;

  update public.pochta_shipments set last_synced_at = '2026-12-22T09:00:00Z'::timestamptz where id = v_s2;
  v_res := public.apply_pochta_status(v_ws, v_s2, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 150000, null, 1, null);
  select last_synced_at into v_sync_ts from public.pochta_shipments where id = v_s2;
  if (v_res->>'changed')::boolean <> false or v_sync_ts <= '2026-12-22T09:00:00Z'::timestamptz then
    raise exception 'SMOKE_M30B_FAIL: equal timestamp tekshiruvi noto''g''ri: %, %', v_res, v_sync_ts;
  end if;

  -- Criterion 6: buyurtma allaqachon operator tomonidan delivered; pochta returned desa ops alert, buyurtma o'zgarmaydi
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o3;
  select shipment_id into v_s3 from public.request_pochta_shipment(v_ws, v_o3, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s3, '12#300', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);
  perform public.apply_pochta_status(v_ws, v_s3, 'picked_up', false, '2026-12-22T10:30:00Z'::timestamptz, 150000, null, 0, null);
  perform * from public.apply_fulfillment_action(v_ws, v_o3, 'deliver', 'admin:ops@sellera.uz', null, null);
  -- pochta returned -> state = 'returned' (Fix #2!), order stays delivered, conflict alert
  perform public.apply_pochta_status(v_ws, v_s3, 'returned', false, '2026-12-22T12:00:00Z'::timestamptz, 150000, null, 1, null);
  if (select state from public.pochta_shipments where id = v_s3) <> 'returned'
     or (select fulfillment_status from public.orders where id = v_o3) <> 'delivered'
     or (select count(*) from public.outbox where order_id = v_o3 and payload->>'alert' = 'pochta_outcome_conflict') <> 1 then
    raise exception 'SMOKE_M30B_FAIL: terminal order vs pochta returned noto''g''ri';
  end if;

  -- Criterion 6 sequential delivered + delivered -> 1 payment, 1 Purchase
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o4;
  select shipment_id into v_s4 from public.request_pochta_shipment(v_ws, v_o4, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s4, '12#400', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);
  perform public.apply_pochta_status(v_ws, v_s4, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 150000, null, 1, null);
  perform * from public.apply_fulfillment_action(v_ws, v_o4, 'deliver', 'admin:ops@sellera.uz', null, null);
  if (select count(*) from public.payments where order_id = v_o4 and provider = 'cash') <> 1
     or (select count(*) from public.outbox where order_id = v_o4 and dedupe_key = 'capi:Purchase:' || v_o4::text) <> 1 then
    raise exception 'SMOKE_M30B_FAIL: sequential operator+pochta delivered da 1 to''lov/1 Purchase bo''lishi kerak';
  end if;

  -- Criterion 7 & Fix #1: auto_deliver = false -> state = 'delivered', order shipped, 0 payment/Purchase
  perform public.patch_integration_config(v_int_id, v_ws, '{"auto_deliver":false}'::jsonb);
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o5;
  select shipment_id into v_s5 from public.request_pochta_shipment(v_ws, v_o5, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s5, '12#500', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);
  perform public.apply_pochta_status(v_ws, v_s5, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 150000, null, 1, null);
  if (select state from public.pochta_shipments where id = v_s5) <> 'delivered'
     or (select fulfillment_status from public.orders where id = v_o5) <> 'shipped'
     or (select count(*) from public.payments where order_id = v_o5) <> 0
     or (select count(*) from public.outbox where order_id = v_o5 and dedupe_key = 'capi:Purchase:' || v_o5::text) <> 0 then
    raise exception 'SMOKE_M30B_FAIL: auto_deliver=false da state=delivered va order=shipped bo''lishi kerak';
  end if;

  -- Keyin auto_deliver yoqilsa ham o'tgan delivered o'zi yopilmaydi
  perform public.patch_integration_config(v_int_id, v_ws, '{"auto_deliver":true}'::jsonb);
  perform public.enqueue_stale_pochta_syncs(20);
  if exists (select 1 from public.outbox where order_id = v_o5 and topic = 'pochta.sync') then
    raise exception 'SMOKE_M30B_FAIL: state=delivered bo''lgan posilka stale sync ga tushmasligi kerak';
  end if;
  if (select fulfillment_status from public.orders where id = v_o5) <> 'shipped' then
    raise exception 'SMOKE_M30B_FAIL: auto_deliver keyin yoqilganda o''tgan buyurtma o''zi yopilmasligi kerak';
  end if;

  -- Criterion 7: cod mismatch
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o6;
  select shipment_id into v_s6 from public.request_pochta_shipment(v_ws, v_o6, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s6, '12#600', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);
  perform public.apply_pochta_status(v_ws, v_s6, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 140000, null, 1, null);
  if (select state from public.pochta_shipments where id = v_s6) <> 'delivered'
     or (select error_code from public.pochta_shipments where id = v_s6) <> 'cod_mismatch'
     or (select fulfillment_status from public.orders where id = v_o6) <> 'shipped'
     or (select count(*) from public.payments where order_id = v_o6) <> 0
     or (select count(*) from public.outbox where order_id = v_o6 and payload->>'alert' = 'pochta_price_mismatch') <> 1 then
    raise exception 'SMOKE_M30B_FAIL: cod_mismatch noto''g''ri';
  end if;

  -- Criterion 7: partial_at != null
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o7;
  select shipment_id into v_s7 from public.request_pochta_shipment(v_ws, v_o7, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s7, '12#700', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);
  perform public.apply_pochta_status(v_ws, v_s7, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 150000, '2026-12-22T11:00:00Z'::timestamptz, 1, null);
  if (select state from public.pochta_shipments where id = v_s7) <> 'delivered'
     or (select error_code from public.pochta_shipments where id = v_s7) <> 'partial_delivery'
     or (select fulfillment_status from public.orders where id = v_o7) <> 'shipped'
     or (select count(*) from public.payments where order_id = v_o7) <> 0
     or (select count(*) from public.outbox where order_id = v_o7 and payload->>'alert' = 'pochta_price_mismatch') <> 1 then
    raise exception 'SMOKE_M30B_FAIL: partial_at noto''g''ri';
  end if;

  -- QO'SHIMCHA: inner PRICE_MISMATCH ushlanadi, ship va state='delivered' saqlanadi
  -- (total_tiyin = 0, paid_tiyin = 0, cod_tiyin = 0 -> tashqi cod tekshiruvidan o'tadi,
  --  apply_fulfillment_action ichida v_cash_amount <= 0 -> PRICE_MISMATCH ko'tariladi)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin, paid_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    0, 0, 0, 0, 0,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o8;
  select shipment_id into v_s8 from public.request_pochta_shipment(v_ws, v_o8, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s8, '12#800', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);
  v_res := public.apply_pochta_status(v_ws, v_s8, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 0, null, 1, null);
  if (select state from public.pochta_shipments where id = v_s8) <> 'delivered'
     or (select error_code from public.pochta_shipments where id = v_s8) <> 'price_mismatch'
     or (select fulfillment_status from public.orders where id = v_o8) <> 'shipped'
     or (select count(*) from public.payments where order_id = v_o8) <> 0
     or (select count(*) from public.outbox where order_id = v_o8 and payload->>'alert' = 'pochta_price_mismatch') <> 1 then
    raise exception 'SMOKE_M30B_FAIL: inner PRICE_MISMATCH noto''g''ri: %', v_res;
  end if;

  -- QO'SHIMCHA: PAYMENT_IN_PROGRESS butun tranzaksiyani qaytaradi (retry uchun)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o9;
  select shipment_id into v_s9 from public.request_pochta_shipment(v_ws, v_o9, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s9, '12#900', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);
  insert into public.payments (workspace_id, order_id, provider, kind, amount_tiyin, state)
  values (v_ws, v_o9, 'atmos', 'full', 15000000, 'pending');
  v_err_caught := false;
  begin
    perform public.apply_pochta_status(v_ws, v_s9, 'delivered', false, '2026-12-22T11:00:00Z'::timestamptz, 150000, null, 1, null);
  exception when others then
    v_err_caught := sqlerrm like '%PAYMENT_IN_PROGRESS%';
  end;
  if not v_err_caught or (select state from public.pochta_shipments where id = v_s9) <> 'active' then
    raise exception 'SMOKE_M30B_FAIL: PAYMENT_IN_PROGRESS rollback qilmadi';
  end if;

  -- Criterion 8 & Fix #10: sinov jo'natmasi buyurtmani o'zgartirmaydi va shipped da ham bekor qilinadi
  perform public.patch_integration_config(v_int_id, v_ws, '{"test_mode":true}'::jsonb);
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o10;
  select shipment_id into v_s10 from public.request_pochta_shipment(v_ws, v_o10, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s10, '12#1000', null, 'created', '2026-12-22T10:00:00Z'::timestamptz);

  -- is_test mismatch -> ops alert, buyurtma o'zgarmaydi
  v_res := public.apply_pochta_status(v_ws, v_s10, 'delivered', false, '2026-12-22T10:30:00Z'::timestamptz, 150000, null, 1, null);
  if (v_res->>'reason') <> 'test_mode_mismatch'
     or (select count(*) from public.outbox where order_id = v_o10 and payload->>'alert' = 'pochta_test_mismatch') <> 1 then
    raise exception 'SMOKE_M30B_FAIL: test_mode_mismatch ishlamadi: %', v_res;
  end if;

  -- Buyurtmani shipped qilsak ham sinov jo'natmasini (hatto in_transit bo'lsa ham) bekor qilish mumkin (Fix #10 + Item 4)
  perform public.apply_pochta_status(v_ws, v_s10, 'in_transit', true, '2026-12-22T10:40:00Z'::timestamptz, 150000, null, 0, null);
  update public.orders set fulfillment_status = 'shipped' where id = v_o10;
  select * into v_r from public.request_pochta_cancel(v_ws, v_o10, 'telegram:Op', 80010);
  if not v_r.changed then
    raise exception 'SMOKE_M30B_FAIL: Item 4 sinov in_transit da pcancel o''tmadi';
  end if;
  perform public.apply_pochta_status(v_ws, v_s10, 'delivered', true, '2026-12-22T11:00:00Z'::timestamptz, 150000, null, 1, null);
  if (select fulfillment_status from public.orders where id = v_o10) <> 'shipped'
     or (select count(*) from public.payments where order_id = v_o10) <> 0 then
    raise exception 'SMOKE_M30B_FAIL: sinov jo''natmasi buyurtma/to''lovga tegdi';
  end if;

  -- Item 2: failed/detached jo'natmaga sync kelsa buyurtma o'zgarmaydi, state o'zgarmaydi, faqat pochta_status + ops alert
  perform public.patch_integration_config(v_int_id, v_ws, '{"test_mode":false}'::jsonb);
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o1;
  select shipment_id into v_s1 from public.request_pochta_shipment(v_ws, v_o1, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.detach_pochta_shipment(v_ws, v_o1, 'admin:boss@sellera.uz');
  v_res := public.apply_pochta_status(v_ws, v_s1, 'delivered', false, '2026-12-22T12:00:00Z'::timestamptz, 150000, null, 1, null);
  if (select state from public.pochta_shipments where id = v_s1) <> 'failed'
     or (select pochta_status from public.pochta_shipments where id = v_s1) <> 'delivered'
     or (select fulfillment_status from public.orders where id = v_o1) <> 'confirmed'
     or (select count(*) from public.payments where order_id = v_o1) <> 0
     or (select count(*) from public.outbox where order_id = v_o1 and payload->>'alert' = 'pochta_outcome_conflict') <> 1 then
    raise exception 'SMOKE_M30B_FAIL: Item 2 detached sync buyurtmani o''zgartirmasligi kerak edi: %', v_res;
  end if;

  -- Item 3: qo'lda delivered qilingan buyurtmada jo'natma active tursa ham erase_customer_data SHIPMENT_ACTIVE bermaydi
  insert into public.customers (workspace_id, phone, name)
  values (v_ws, '998901239933', 'Erase Test')
  returning id into v_cust;
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Erase Test', '998901239933', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o1;
  select shipment_id into v_s1 from public.request_pochta_shipment(v_ws, v_o1, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  perform public.complete_pochta_create(v_ws, v_s1, '12#ERASE', null, 'created', null);
  update public.orders set fulfillment_status = 'delivered', payment_status = 'paid' where id = v_o1;
  perform public.erase_customer_data('998901239933', 'admin:boss@sellera.uz', false);
  if (select customer_phone from public.orders where id = v_o1) <> '000000000000' then
    raise exception 'SMOKE_M30B_FAIL: Item 3 delivered buyurtmada erase_customer_data ishlamadi';
  end if;

  -- Criterion 11: cod_tiyin 100 ga bo'linmasa rad
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity,
    subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method,
    region, district, address
  ) values (
    v_ws, v_funnel, v_prod, v_cust, gen_random_uuid()::text, 'm30b:' || gen_random_uuid()::text,
    'Ali Valiyev', '998901230030', 1,
    15000050, 0, 0, 15000050,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 12'
  ) returning id into v_o11;
  v_err_caught := false;
  begin
    perform * from public.request_pochta_shipment(v_ws, v_o11, 99012, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op', null);
  exception when others then
    v_err_caught := sqlerrm like '%COD_NOT_WHOLE_UZS%';
  end;
  if not v_err_caught then
    raise exception 'SMOKE_M30B_FAIL: cod_tiyin %% 100 != 0 rad etilmadi';
  end if;

  raise notice 'SMOKE_M30B_OK';
end $$;

rollback;

-- Item 12: dblink bilan haqiqiy parallel poyga sinovlari (seed commit -> dblink -> cleanup)
create extension if not exists dblink;

begin;
insert into public.pochta_districts (id, region_id, region_name, name_uz, active, synced_at)
values (99088, 1, 'Toshkent shahri', 'Chilonzor tumani', true, now())
on conflict (id) do update set active = true;

insert into public.workspaces (id, name, slug, telegram_chat_id)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'M30B Dblink', 'm30b-dblink', -10030888)
on conflict (id) do nothing;

insert into public.products (id, workspace_id, name)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Dblink Product')
on conflict (id) do nothing;

insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
values ('cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', 'm30b-dblink-f', 'active', 15000000, 0)
on conflict (id) do nothing;

insert into public.customers (id, workspace_id, phone, name)
values ('dddddddd-dddd-4ddd-8ddd-ddddddddddd1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '998908880088', 'Dblink Buyer')
on conflict (id) do nothing;

do $$
declare
  v_sec uuid;
begin
  v_sec := public.app_create_secret('oson_pochta:dblink:smoke', '{"api_key":"op_live_dblink1234","webhook_secret":"wh_dblink"}');
  insert into public.integrations (workspace_id, provider, status, secret_id, config)
  values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'oson_pochta',
    'connected',
    v_sec,
    '{"unit_weight_g":500,"test_mode":false,"auto_deliver":true,"has_api_key":true,"has_webhook_secret":true,"key_version":"kv-db","key_verified_at":"2026-12-22T10:00:00Z"}'::jsonb
  )
  on conflict (workspace_id, provider) do update set status = 'connected', secret_id = v_sec;
end $$;

insert into public.orders (
  id, workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
  customer_name, customer_phone, quantity,
  subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
  stage, payment_status, fulfillment_status, payment_method,
  region, district, address
) values
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    'dblink-tok-1', 'dblink-idem-1',
    'Dblink Buyer', '998908880088', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 1'
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
    'dblink-tok-2', 'dblink-idem-2',
    'Dblink Buyer', '998908880088', 1,
    15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'confirmed', 'cod',
    'Toshkent shahri', 'Chilonzor tumani', 'Qatortol 2'
  );

do $$
declare
  v_ws uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_o_b uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
  v_s_b uuid;
begin
  select shipment_id into v_s_b from public.request_pochta_shipment(
    v_ws, v_o_b, 99088, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op1', null
  );
  perform public.complete_pochta_create(v_ws, v_s_b, '12#DBLINK', null, 'created', null);
  perform public.apply_pochta_status(v_ws, v_s_b, 'picked_up', false, '2026-12-22T10:05:00Z'::timestamptz, 150000, null, 0, null);
end $$;

commit;

do $$
declare
  v_ws uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_o_a uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
  v_o_b uuid := 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';
  v_s_b uuid;
  v_cnt int;
  v_pay int;
  v_pur int;
begin
  select id into v_s_b from public.pochta_shipments where order_id = v_o_b;

  -- Parallel Test A: 2 operator bir vaqtda request_pochta_shipment chaqiradi -> 1 jo'natma
  perform public.dblink_connect('c1', 'dbname=postgres user=postgres');
  perform public.dblink_connect('c2', 'dbname=postgres user=postgres');

  perform public.dblink_send_query(
    'c1',
    format('select changed, already_open from public.request_pochta_shipment(%L, %L, 99088, %L, %L, %L, null)',
      v_ws, v_o_a, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op1')
  );
  perform public.dblink_send_query(
    'c2',
    format('select changed, already_open from public.request_pochta_shipment(%L, %L, 99088, %L, %L, %L, null)',
      v_ws, v_o_a, 'Toshkent shahri', 'Chilonzor tumani', 'telegram:Op2')
  );

  perform * from public.dblink_get_result('c1') as t(changed boolean, already_open boolean);
  perform * from public.dblink_get_result('c1') as t(res text);
  perform * from public.dblink_get_result('c2') as t(changed boolean, already_open boolean);
  perform * from public.dblink_get_result('c2') as t(res text);

  select count(*) into v_cnt from public.pochta_shipments where order_id = v_o_a;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M30B_FAIL: dblink parallel request_pochta_shipment da % ta jo''natma ochildi', v_cnt;
  end if;

  -- Parallel Test B: operator deliver + pochta delivered bir vaqtda -> 1 to'lov, 1 Purchase
  perform public.dblink_send_query(
    'c1',
    format('select changed from public.apply_fulfillment_action(%L, %L, %L, %L, null, null)',
      v_ws, v_o_b, 'deliver', 'admin:ops@sellera.uz')
  );
  perform public.dblink_send_query(
    'c2',
    format('select public.apply_pochta_status(%L, %L, %L, false, %L, 150000, null, 1, null)',
      v_ws, v_s_b, 'delivered', '2026-12-22T11:00:00Z')
  );

  perform * from public.dblink_get_result('c1') as t(changed boolean);
  perform * from public.dblink_get_result('c1') as t(res text);
  perform * from public.dblink_get_result('c2') as t(res jsonb);
  perform * from public.dblink_get_result('c2') as t(res text);

  perform public.dblink_disconnect('c1');
  perform public.dblink_disconnect('c2');

  select count(*) into v_pay from public.payments where order_id = v_o_b and provider = 'cash';
  select count(*) into v_pur from public.outbox where order_id = v_o_b and dedupe_key = 'capi:Purchase:' || v_o_b::text;
  if v_pay <> 1 or v_pur <> 1 then
    raise exception 'SMOKE_M30B_FAIL: dblink parallel delivered da payments=%, purchases=%', v_pay, v_pur;
  end if;

  raise notice 'SMOKE_M30B_DBLINK_OK';
end $$;

-- Dblink seed tozalash
delete from public.outbox where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.order_events where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.payments where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.pochta_shipments where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.orders where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.integrations where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.customers where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.funnels where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.products where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.workspaces where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
delete from public.pochta_districts where id = 99088;

