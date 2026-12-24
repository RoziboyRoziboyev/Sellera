-- M36 SQL smoke test: agent_calls, customers.agent_opt_out, erase trigger,
-- Tashkent ish vaqti chegaralari, 3 xil lid, kunlik/24s limit, ikkinchi urinish,
-- save_agent_result (holat/manzilga tegmaydi), do_not_call, dblink parallel sinovlar.
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_funnel uuid := gen_random_uuid();
  v_c1 uuid := gen_random_uuid();
  v_c2 uuid := gen_random_uuid();
  v_c3 uuid := gen_random_uuid();
  v_c_dnc uuid := gen_random_uuid();
  v_c_erase uuid := gen_random_uuid();
  v_o_ab uuid;
  v_o_pay uuid;
  v_o_cod uuid;
  v_o_paid uuid;
  v_o_old uuid;
  v_o_before uuid;
  v_o_same_phone uuid;
  v_o_daily_2 uuid;
  v_o_dnc_new uuid;
  v_o_erase uuid;
  v_o_retry uuid;
  v_o_declined uuid;
  v_o_dec_fail uuid;
  v_o_skip_cod uuid;
  v_call_id uuid;
  v_call_id2 uuid;
  v_retry_id uuid;
  v_res jsonb;
  v_beg record;
  v_cnt int;
  v_sec uuid;
  v_rate_err boolean := false;
  -- 2026-12-24 Toshkent (UTC+5):
  v_0859 timestamptz := '2026-12-24 03:59:00+00';
  v_0900 timestamptz := '2026-12-24 04:00:00+00';
  v_1000 timestamptz := '2026-12-24 05:00:00+00';
  v_1959 timestamptz := '2026-12-24 14:59:00+00';
  v_2000 timestamptz := '2026-12-24 15:00:00+00';
  v_enabled timestamptz := '2026-12-24 01:00:00+00';
begin
  -- Test: checks_schema_30_and_revoked_privileges
  if public.schema_version() < 30 then
    raise exception 'SMOKE_M36_FAIL: schema_version() >= 30 kutilgan';
  end if;

  if has_table_privilege('anon', 'public.agent_calls', 'SELECT')
     or has_table_privilege('anon', 'public.agent_calls', 'INSERT')
     or has_table_privilege('anon', 'public.agent_calls', 'UPDATE')
     or has_table_privilege('anon', 'public.agent_calls', 'DELETE')
     or has_table_privilege('authenticated', 'public.agent_calls', 'SELECT')
     or has_table_privilege('authenticated', 'public.agent_calls', 'INSERT')
     or has_table_privilege('authenticated', 'public.agent_calls', 'UPDATE')
     or has_table_privilege('authenticated', 'public.agent_calls', 'DELETE') then
    raise exception 'SMOKE_M36_FAIL: agent_calls anon/authenticated ga ochiq';
  end if;

  if has_function_privilege('anon', 'public.scrub_agent_calls_on_order_erase()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.scrub_agent_calls_on_order_erase()', 'EXECUTE')
     or has_function_privilege('anon', 'public.next_agent_window_start(timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.next_agent_window_start(timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.enqueue_due_agent_calls(int,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_due_agent_calls(int,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.begin_agent_call(uuid,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.begin_agent_call(uuid,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.record_agent_call_state(uuid,uuid,text,text,text,text,text,text,numeric,numeric,boolean,int,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.record_agent_call_state(uuid,uuid,text,text,text,text,text,text,numeric,numeric,boolean,int,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.save_agent_result(uuid,text,text,text,text,text,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.save_agent_result(uuid,text,text,text,text,text,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.enqueue_agent_test_call(uuid,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_agent_test_call(uuid,text,timestamptz)', 'EXECUTE')
     or has_function_privilege('anon', 'public.apply_agent_setup_result(uuid,text,text,text,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.apply_agent_setup_result(uuid,text,text,text,jsonb)', 'EXECUTE')
     or has_function_privilege('anon', 'public.disconnect_gapi_integration(uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.disconnect_gapi_integration(uuid)', 'EXECUTE') then
    raise exception 'SMOKE_M36_FAIL: M31 funksiyalari anon/authenticated ga ochiq';
  end if;

  -- Fixtures
  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values
    (v_ws, 'M31 Test', 'm31-' || substr(v_ws::text, 1, 8), -10031001),
    (v_ws2, 'M31 Other', 'm31-o-' || substr(v_ws2::text, 1, 8), -10031002);

  insert into public.products (id, workspace_id, name)
  values (v_prod, v_ws, 'M31 Mahsulot');

  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_funnel, v_ws, v_prod, 'm31-f-' || substr(v_funnel::text, 1, 8), 'active', 15000000, 3000000);

  insert into public.customers (id, workspace_id, phone, name) values
    (v_c1, v_ws, '998901110001', 'Ali'),
    (v_c2, v_ws, '998901110002', 'Vali'),
    (v_c3, v_ws, '998901110003', 'Gani'),
    (v_c_dnc, v_ws, '998901110004', 'DNC'),
    (v_c_erase, v_ws, '998901110005', 'Erase');

  v_sec := public.app_create_secret('gapi:smoke', '{"token":"gapi_smoke_tok","function_secret":"fn_smoke_sec_01234567890123456789"}');
  insert into public.integrations (workspace_id, provider, status, secret_id, config)
  values (
    v_ws,
    'gapi',
    'connected',
    v_sec,
    jsonb_build_object(
      'line_id', 'line-1',
      'agent_id', 'agent-1',
      'auto_abandoned', true,
      'auto_cod', true,
      'auto_enabled_at', to_char(v_enabled at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      'daily_call_limit', 30
    )
  );

  -- Test: enqueue_all_three_lead_types_and_skip_paid
  -- 1) lead_captured -> abandoned (>1 min old)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, created_at, abandoned_at
  ) values (
    v_ws, v_funnel, v_prod, v_c1, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Ali', '998901110001', 1, 15000000, 3000000, 3000000, 18000000,
    'abandoned', 'unpaid', 'new', v_1000 - interval '10 minutes', v_1000 - interval '2 minutes'
  ) returning id into v_o_ab;

  -- 2) payment_started -> abandoned (>1 min old)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_started_at, created_at, abandoned_at
  ) values (
    v_ws, v_funnel, v_prod, v_c2, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Vali', '998901110002', 1, 15000000, 3000000, 3000000, 18000000,
    'abandoned', 'unpaid', 'new', v_1000 - interval '20 minutes', v_1000 - interval '25 minutes', v_1000 - interval '3 minutes'
  ) returning id into v_o_pay;

  -- 3) placed + cod (>3 min old)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c3, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Gani', '998901110003', 1, 15000000, 3000000, 3000000, 18000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '10 minutes', v_1000 - interval '4 minutes'
  ) returning id into v_o_cod;

  -- To'langan buyurtma (tushmasligi kerak)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin, paid_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c_dnc, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'DNC', '998901110004', 1, 15000000, 3000000, 3000000, 18000000, 18000000,
    'placed', 'paid', 'new', 'atmos_full', v_1000 - interval '10 minutes', v_1000 - interval '4 minutes'
  ) returning id into v_o_paid;

  -- Test: skips_orders_before_auto_enabled_at_and_older_than_24h
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c_erase, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Before', '998901110005', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_enabled - interval '5 minutes', v_enabled - interval '4 minutes'
  ) returning id into v_o_before;

  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c_erase, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Old24h', '998901110005', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '25 hours', v_1000 - interval '24 hours 50 minutes'
  ) returning id into v_o_old;

  -- Test: tashkent_business_hours_boundaries (08:59 -> 0, 20:00 -> 0, 09:00 -> ok, 19:59 -> ok)
  if public.enqueue_due_agent_calls(10, v_0859) <> 0 then
    raise exception 'SMOKE_M36_FAIL: 08:59 Toshkentda navbatga tushmasligi kerak';
  end if;
  if public.enqueue_due_agent_calls(10, v_2000) <> 0 then
    raise exception 'SMOKE_M36_FAIL: 20:00 Toshkentda navbatga tushmasligi kerak';
  end if;
  if public.next_agent_window_start(v_0859) <> v_0900 then
    raise exception 'SMOKE_M36_FAIL: 08:59 window_start 09:00 bo''lishi kerak';
  end if;
  if public.next_agent_window_start(v_1959) <> v_1959 then
    raise exception 'SMOKE_M36_FAIL: 19:59 window_start o''zi bo''lishi kerak';
  end if;
  if public.next_agent_window_start(v_2000) <> v_0900 + interval '1 day' then
    raise exception 'SMOKE_M36_FAIL: 20:00 window_start ertasi 09:00 bo''lishi kerak';
  end if;

  -- 10:00 da faqat 3 ta mos buyurtma tushadi (v_o_ab, v_o_pay, v_o_cod)
  v_cnt := public.enqueue_due_agent_calls(10, v_1000);
  if v_cnt <> 3 then
    raise exception 'SMOKE_M36_FAIL: 3 xil lid tushishi kerak edi, tushdi: %', v_cnt;
  end if;
  if exists (select 1 from public.agent_calls where order_id in (v_o_paid, v_o_before, v_o_old)) then
    raise exception 'SMOKE_M36_FAIL: to''langan, auto_enabled_at dan oldingi yoki 24s dan eski buyurtma navbatga tushdi';
  end if;

  -- Test: begin_agent_call_skips_when_order_handled
  select id into v_call_id from public.agent_calls where order_id = v_o_ab;
  update public.orders set fulfillment_status = 'confirmed' where id = v_o_ab;
  select * into v_beg from public.begin_agent_call(v_call_id, v_1000);
  if v_beg.action <> 'skip' or (select state from public.agent_calls where id = v_call_id) <> 'skipped' then
    raise exception 'SMOKE_M36_FAIL: operator confirmed qilganda skipped bo''lishi kerak: %', v_beg;
  end if;

  select id into v_call_id from public.agent_calls where order_id = v_o_pay;
  update public.orders set payment_status = 'paid', paid_tiyin = total_tiyin where id = v_o_pay;
  select * into v_beg from public.begin_agent_call(v_call_id, v_1000);
  if v_beg.action <> 'skip' then
    raise exception 'SMOKE_M36_FAIL: xaridor to''laganda skip bo''lishi kerak: %', v_beg;
  end if;

  -- Test: second_attempt_retry_rules_and_cod_after_skipped
  -- v_o_ab da abandoned skipped bo'lgan edi; endi COD ga o'tsa, cod qo'ng'irog'i ishlaydi
  update public.orders
  set stage = 'placed', payment_method = 'cod', fulfillment_status = 'new', placed_at = v_1000 - interval '5 minutes'
  where id = v_o_ab;
  v_cnt := public.enqueue_due_agent_calls(5, v_1000 + interval '25 hours');
  -- Yangi cod buyurtma yaratib tekshiramiz (v_o_ab 24h ichida qolishi uchun alohida buyurtma)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c_erase, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Retry', '998901110091', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '10 minutes', v_1000 - interval '5 minutes'
  ) returning id into v_o_skip_cod;
  insert into public.agent_calls (workspace_id, order_id, kind, attempt, state, created_at)
  values (v_ws, v_o_skip_cod, 'abandoned', 1, 'skipped', v_1000 - interval '6 minutes');

  v_cnt := public.enqueue_due_agent_calls(5, v_1000);
  if v_cnt < 1
     or not exists (select 1 from public.agent_calls where order_id = v_o_skip_cod and kind = 'cod' and state = 'queued') then
    raise exception 'SMOKE_M36_FAIL: skipped abandoned dan keyin cod ishlamadi';
  end if;

  -- Test: no_answer -> 2-urinish 60 daq dan keyin haqiqatan dial bo'ladi, 3-si yo'q
  select id into v_call_id from public.agent_calls where order_id = v_o_cod;
  select * into v_beg from public.begin_agent_call(v_call_id, v_1000);
  if v_beg.action <> 'dial' then
    raise exception 'SMOKE_M36_FAIL: birinchi urinish dial bo''lishi kerak: %', v_beg;
  end if;
  v_res := public.record_agent_call_state(v_ws, v_call_id, 'failed', 'gapi-1', 'room-1', 'no_answer', null, 'no_answer', 0, 0, false, 1, v_1000);
  v_retry_id := (v_res->>'retry_call_id')::uuid;
  if v_retry_id is null then
    raise exception 'SMOKE_M36_FAIL: no_answer dan keyin 2-urinish yaratilmadi: %', v_res;
  end if;
  select * into v_beg from public.begin_agent_call(v_retry_id, v_1000 + interval '60 minutes');
  if v_beg.action <> 'dial' then
    raise exception 'SMOKE_M36_FAIL: 2-urinish skipped emas, dial bo''lishi kerak: %', v_beg;
  end if;
  v_res := public.record_agent_call_state(v_ws, v_retry_id, 'failed', 'gapi-2', 'room-2', 'no_answer', null, 'no_answer', 0, 0, false, 1, v_1000 + interval '61 minutes');
  if (v_res->>'retry_call_id') is not null then
    raise exception 'SMOKE_M36_FAIL: 3-urinish yaratilmasligi kerak edi';
  end if;

  -- Test: declined da 2-urinish yo'q
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c1, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Dec', '998901110092', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '10 minutes', v_1000 - interval '5 minutes'
  ) returning id into v_o_declined;
  insert into public.agent_calls (workspace_id, order_id, kind, attempt, state, gapi_call_id, room, created_at)
  values (v_ws, v_o_declined, 'cod', 1, 'dialing', 'gapi-dec', 'room-dec', v_1000) returning id into v_call_id;
  v_res := public.record_agent_call_state(v_ws, v_call_id, 'failed', 'gapi-dec', 'room-dec', 'declined', null, null, 0, 0, false, 1, v_1000);
  if (v_res->>'retry_call_id') is not null then
    raise exception 'SMOKE_M36_FAIL: declined dan keyin 2-urinish yaratilmasligi kerak';
  end if;

  -- Test: no_second_attempt_when_decision_already_saved (Tuzatish #4)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, region, district, address, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c2, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'DecFail', '998901110093', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', 'Toshkent shahri', 'Chilonzor tumani', 'Eski 1', v_1000 - interval '10 minutes', v_1000 - interval '5 minutes'
  ) returning id into v_o_dec_fail;
  insert into public.agent_calls (workspace_id, order_id, kind, attempt, state, gapi_call_id, room, created_at)
  values (v_ws, v_o_dec_fail, 'cod', 1, 'dialing', 'gapi-df', 'room-df', v_1000) returning id into v_call_id;

  -- Test: save_agent_result_never_mutates_order_state_or_address
  v_res := public.save_agent_result(v_ws, 'room-df', 'gapi-df', 'confirmed', 'Yangi ko''cha 9', null, 'Ok', v_1000);
  if (v_res->>'saved')::boolean <> true then
    raise exception 'SMOKE_M36_FAIL: save_agent_result failed: %', v_res;
  end if;
  if (select stage || ':' || fulfillment_status || ':' || coalesce(address, '') from public.orders where id = v_o_dec_fail) <> 'placed:new:Eski 1' then
    raise exception 'SMOKE_M36_FAIL: save_agent_result buyurtma holati yoki manziliga tegdi!';
  end if;
  -- endi outcome = 'agent_failed' kelsa ham 2-urinish yaratilmasligi kerak
  v_res := public.record_agent_call_state(v_ws, v_call_id, 'ended', 'gapi-df', 'room-df', 'agent_hung_up', 'agent_failed', null, 30, 1.5, false, 1, v_1000);
  if (v_res->>'retry_call_id') is not null then
    raise exception 'SMOKE_M36_FAIL: decision bor paytda agent_failed da 2-urinish yaratilmasligi kerak';
  end if;

  -- Test: do_not_call_sets_opt_out_and_blocks_future_orders
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c_dnc, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'DNC', '998901110004', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '10 minutes', v_1000 - interval '5 minutes'
  ) returning id into v_o_dnc_new;
  insert into public.agent_calls (workspace_id, order_id, kind, attempt, state, gapi_call_id, room, created_at)
  values (v_ws, v_o_dnc_new, 'cod', 1, 'dialing', 'gapi-dnc', 'room-dnc', v_1000) returning id into v_call_id;
  perform public.save_agent_result(v_ws, 'room-dnc', 'gapi-dnc', 'do_not_call', null, null, null, v_1000);
  if (select agent_opt_out from public.customers where id = v_c_dnc) <> true then
    raise exception 'SMOKE_M36_FAIL: do_not_call agent_opt_out ni yoqmadi';
  end if;
  -- Eski qo'ng'iroqni 25 soat oldinga surib, 24s limit emas, aynan agent_opt_out bloklashini tekshiramiz
  update public.agent_calls set created_at = v_1000 - interval '25 hours', dialed_at = v_1000 - interval '25 hours' where id = v_call_id;
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c_dnc, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'DNC2', '998901110004', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '5 minutes', v_1000 - interval '4 minutes'
  ) returning id into v_o_retry;
  perform public.enqueue_due_agent_calls(5, v_1000);
  if exists (select 1 from public.agent_calls where order_id = v_o_retry) then
    raise exception 'SMOKE_M36_FAIL: opt_out mijozning yangi buyurtmasi navbatga tushdi';
  end if;

  -- Test: enforces_daily_limit_opt_out_and_phone_24h_cap (bitta chaqiruv ichida bir telefonli 2 buyurtma)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values
    (
      v_ws, v_funnel, v_prod, v_c_erase, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
      'SamePhone1', '998901110077', 1, 15000000, 0, 0, 15000000,
      'placed', 'unpaid', 'new', 'cod', v_1000 - interval '10 minutes', v_1000 - interval '5 minutes'
    ),
    (
      v_ws, v_funnel, v_prod, v_c_erase, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
      'SamePhone2', '998901110077', 1, 15000000, 0, 0, 15000000,
      'placed', 'unpaid', 'new', 'cod', v_1000 - interval '9 minutes', v_1000 - interval '4 minutes'
    );
  perform public.enqueue_due_agent_calls(10, v_1000);
  select count(*) into v_cnt
  from public.agent_calls ac
  join public.orders o on o.id = ac.order_id
  where o.customer_phone = '998901110077' and ac.state <> 'skipped';
  if v_cnt <> 1 then
    raise exception 'SMOKE_M36_FAIL: bitta chaqiruvda bir telefonli 2 buyurtmadan % ta tushdi', v_cnt;
  end if;

  -- Test: erase_customer_data_clears_heard_fields_and_skips_queued
  insert into public.customers (workspace_id, phone, name)
  values (v_ws, '998901119988', 'ToClear') returning id into v_c_erase;
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c_erase, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'ToClear', '998901119988', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '5 minutes', v_1000 - interval '4 minutes'
  ) returning id into v_o_erase;
  insert into public.agent_calls (workspace_id, order_id, kind, attempt, state, heard_address, heard_note, callback_text, created_at)
  values (v_ws, v_o_erase, 'cod', 1, 'queued', 'Maxfiy ko''cha 77', 'Izoh', 'Ertaga', v_1000) returning id into v_call_id2;

  perform public.erase_customer_data('998901119988', 'admin:boss@sellera.uz', false);
  if exists (
    select 1 from public.agent_calls
    where id = v_call_id2
      and (heard_address is not null or heard_note is not null or callback_text is not null or state <> 'skipped')
  ) then
    raise exception 'SMOKE_M36_FAIL: erase_customer_data eshitilgan matnlarni tozalamadi yoki queued ni skipped qilmadi';
  end if;

  -- Test (Javob #3): sinov qo'ng'irog'i ish vaqtidan tashqarida (22:00 Toshkent) darhol dial bo'ladi,
  -- 10 daqiqada 4-urinish RATE_LIMITED, yakunida test_phone null qilinadi
  v_call_id := public.enqueue_agent_test_call(v_ws, '998901119901', v_2000 + interval '2 hours');
  select * into v_beg from public.begin_agent_call(v_call_id, v_2000 + interval '2 hours');
  if v_beg.action <> 'dial' or v_beg.test_phone <> '998901119901' then
    raise exception 'SMOKE_M36_FAIL: sinov qo''ng''irog''i 22:00 Toshkentda darhol ketmadi: %', v_beg;
  end if;
  perform public.record_agent_call_state(v_ws, v_call_id, 'ended', 'gapi-test-1', 'room-test-1', 'agent_hung_up', 'agreed', null, 15, 0.5, false, 1, v_2000 + interval '2 hours 1 minute');
  if (select test_phone from public.agent_calls where id = v_call_id) is not null then
    raise exception 'SMOKE_M36_FAIL: sinov qo''ng''irog''i yakunlanganda test_phone null bo''lmadi';
  end if;
  perform public.enqueue_agent_test_call(v_ws, '998901119902', v_2000 + interval '2 hours');
  perform public.enqueue_agent_test_call(v_ws, '998901119903', v_2000 + interval '2 hours');
  v_rate_err := false;
  begin
    perform public.enqueue_agent_test_call(v_ws, '998901119904', v_2000 + interval '2 hours');
  exception when others then
    v_rate_err := sqlerrm like '%RATE_LIMITED%';
  end;
  if not v_rate_err then
    raise exception 'SMOKE_M36_FAIL: 10 daqiqada 4-sinov qo''ng''irog''i RATE_LIMITED bermadi';
  end if;

  -- Test (Tuzatish #2): dialing qator (gapi_call_id null) ish vaqti tugaganda failed + unknown_dial (skipped emas!)
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c1, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'UnkDial', '998901110095', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1959 - interval '10 minutes', v_1959 - interval '5 minutes'
  ) returning id into v_o_retry;
  insert into public.agent_calls (workspace_id, order_id, kind, attempt, state, dialed_at, created_at)
  values (v_ws, v_o_retry, 'cod', 1, 'dialing', v_1959, v_1959) returning id into v_call_id;
  select * into v_beg from public.begin_agent_call(v_call_id, v_2000);
  if v_beg.action <> 'unknown_dial'
     or (select state || ':' || coalesce(error_code, '') from public.agent_calls where id = v_call_id) <> 'failed:unknown_dial' then
    raise exception 'SMOKE_M36_FAIL: dialing qator ish vaqti tugaganda failed:unknown_dial bo''lishi kerak: %', v_beg;
  end if;

  -- Test (Tuzatish #3): HTTP 429 da dialing qator (gapi_call_id null) queued ga qaytadi va dialed_at null bo'ladi
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
  ) values (
    v_ws, v_funnel, v_prod, v_c2, gen_random_uuid()::text, 'm31:' || gen_random_uuid()::text,
    'Rate429', '998901110096', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', v_1000 - interval '10 minutes', v_1000 - interval '5 minutes'
  ) returning id into v_o_retry;
  insert into public.agent_calls (workspace_id, order_id, kind, attempt, state, dialed_at, created_at)
  values (v_ws, v_o_retry, 'cod', 1, 'dialing', v_1000, v_1000) returning id into v_call_id;
  v_res := public.record_agent_call_state(v_ws, v_call_id, 'queued', null, null, null, null, null, null, null, false, 1, v_1000);
  if (select state from public.agent_calls where id = v_call_id) <> 'queued'
     or (select dialed_at from public.agent_calls where id = v_call_id) is not null then
    raise exception 'SMOKE_M36_FAIL: 429 da dialing qator queued ga qaytmadi: %', v_res;
  end if;

  raise notice 'SMOKE_M36_OK';
end $$;

rollback;

-- Tuzatish #1: dblink bilan haqiqiy parallel poyga sinovlari
create extension if not exists dblink;

begin;
insert into public.workspaces (id, name, slug, telegram_chat_id)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'M31 Dblink', 'm31-dblink', -10031888)
on conflict (id) do nothing;

insert into public.products (id, workspace_id, name)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'M31 Dblink Prod')
on conflict (id) do nothing;

insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccc31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb31', 'm31-dblink-f', 'active', 15000000, 0)
on conflict (id) do nothing;

insert into public.customers (id, workspace_id, phone, name) values
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd30', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', '998907770001', 'SameOrder'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd31', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', '998907770011', 'SamePhone'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd32', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', '998907770021', 'Lim1'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd33', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', '998907770022', 'Lim2')
on conflict (id) do nothing;

do $$
declare
  v_sec uuid;
begin
  v_sec := public.app_create_secret('gapi:dblink:smoke', '{"token":"gapi_dl","function_secret":"fn_dl_01234567890123456789012345"}');
  insert into public.integrations (workspace_id, provider, status, secret_id, config)
  values (
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31',
    'gapi',
    'connected',
    v_sec,
    '{"line_id":"l1","agent_id":"a1","auto_abandoned":true,"auto_cod":true,"auto_enabled_at":"2026-12-24T01:00:00Z","daily_call_limit":30}'::jsonb
  )
  on conflict (workspace_id, provider) do update set status = 'connected', secret_id = v_sec;
end $$;

-- 1-blok seed: bitta buyurtma (dblink_parallel_same_order)
insert into public.orders (
  id, workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
  customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
  stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
) values (
  'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee30',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'cccccccc-cccc-4ccc-8ccc-cccccccccc31', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb31',
  'dddddddd-dddd-4ddd-8ddd-dddddddddd30', 'm31-dl-tok-0', 'm31-dl-idem-0',
  'SameOrder', '998907770001', 1, 15000000, 0, 0, 15000000,
  'placed', 'unpaid', 'new', 'cod', '2026-12-24 04:49:00+00', '2026-12-24 04:54:00+00'
);
commit;

-- 1) dblink_parallel_same_order: 1 buyurtma, 2 parallel worker -> 1 agent_calls qatori
do $$
declare
  v_ws uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
  v_cnt int;
begin
  perform public.dblink_connect('m31_c1', 'dbname=postgres user=postgres');
  perform public.dblink_connect('m31_c2', 'dbname=postgres user=postgres');

  perform public.dblink_send_query('m31_c1', 'select public.enqueue_due_agent_calls(5, ''2026-12-24 05:00:00+00''::timestamptz)');
  perform public.dblink_send_query('m31_c2', 'select public.enqueue_due_agent_calls(5, ''2026-12-24 05:00:00+00''::timestamptz)');
  perform * from public.dblink_get_result('m31_c1') as t(res int);
  perform * from public.dblink_get_result('m31_c1') as t(res text);
  perform * from public.dblink_get_result('m31_c2') as t(res int);
  perform * from public.dblink_get_result('m31_c2') as t(res text);

  perform public.dblink_disconnect('m31_c1');
  perform public.dblink_disconnect('m31_c2');

  select count(*) into v_cnt from public.agent_calls where order_id = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee30';
  if v_cnt <> 1 then
    raise exception 'SMOKE_M36_FAIL: dblink_parallel_same_order da % ta qator ochildi', v_cnt;
  end if;
end $$;

-- 2-blok seed (commit qilinadi — boshqa connection ko'rishi uchun)
begin;
insert into public.orders (
  id, workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
  customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
  stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
) values
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee31',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'cccccccc-cccc-4ccc-8ccc-cccccccccc31', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb31',
    'dddddddd-dddd-4ddd-8ddd-dddddddddd31', 'm31-dl-tok-1', 'm31-dl-idem-1',
    'SamePhone', '998907770011', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', '2026-12-24 04:50:00+00', '2026-12-24 04:55:00+00'
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee32',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'cccccccc-cccc-4ccc-8ccc-cccccccccc31', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb31',
    'dddddddd-dddd-4ddd-8ddd-dddddddddd31', 'm31-dl-tok-2', 'm31-dl-idem-2',
    'SamePhone', '998907770011', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', '2026-12-24 04:51:00+00', '2026-12-24 04:56:00+00'
  );
commit;

-- 2) dblink_parallel_same_phone_two_orders: bir telefonli 2 xil buyurtma, 2 parallel worker -> faqat 1 qator
do $$
declare
  v_ws uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
  v_cnt int;
begin
  perform public.dblink_connect('m31_c1', 'dbname=postgres user=postgres');
  perform public.dblink_connect('m31_c2', 'dbname=postgres user=postgres');

  perform public.dblink_send_query('m31_c1', 'select public.enqueue_due_agent_calls(5, ''2026-12-24 05:00:00+00''::timestamptz)');
  perform public.dblink_send_query('m31_c2', 'select public.enqueue_due_agent_calls(5, ''2026-12-24 05:00:00+00''::timestamptz)');
  perform * from public.dblink_get_result('m31_c1') as t(res int);
  perform * from public.dblink_get_result('m31_c1') as t(res text);
  perform * from public.dblink_get_result('m31_c2') as t(res int);
  perform * from public.dblink_get_result('m31_c2') as t(res text);

  perform public.dblink_disconnect('m31_c1');
  perform public.dblink_disconnect('m31_c2');

  select count(*) into v_cnt
  from public.agent_calls ac
  join public.orders o on o.id = ac.order_id
  where ac.workspace_id = v_ws and o.customer_phone = '998907770011';
  if v_cnt <> 1 then
    raise exception 'SMOKE_M36_FAIL: dblink_parallel_same_phone_two_orders da % ta qator ochildi', v_cnt;
  end if;
end $$;

-- 3-blok seed (commit qilinadi — boshqa connection ko'rishi uchun)
begin;
update public.integrations
set config = config || jsonb_build_object(
  'daily_call_limit',
  (select count(*)::int + 1 from public.agent_calls where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31')
)
where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31' and provider = 'gapi';

insert into public.orders (
  id, workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
  customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
  stage, payment_status, fulfillment_status, payment_method, created_at, placed_at
) values
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee33',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'cccccccc-cccc-4ccc-8ccc-cccccccccc31', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb31',
    'dddddddd-dddd-4ddd-8ddd-dddddddddd32', 'm31-dl-tok-3', 'm31-dl-idem-3',
    'Lim1', '998907770021', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', '2026-12-24 04:50:00+00', '2026-12-24 04:55:00+00'
  ),
  (
    'eeeeeeee-eeee-4eee-8eee-eeeeeeeeee34',
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31', 'cccccccc-cccc-4ccc-8ccc-cccccccccc31', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb31',
    'dddddddd-dddd-4ddd-8ddd-dddddddddd33', 'm31-dl-tok-4', 'm31-dl-idem-4',
    'Lim2', '998907770022', 1, 15000000, 0, 0, 15000000,
    'placed', 'unpaid', 'new', 'cod', '2026-12-24 04:51:00+00', '2026-12-24 04:56:00+00'
  );
commit;

-- 3) dblink_parallel_daily_limit_one_slot: limit = joriy + 1, 2 xil telefonli buyurtma -> faqat 1 ta qo'shiladi
do $$
declare
  v_ws uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
  v_limit int;
  v_cnt int;
begin
  select (config->>'daily_call_limit')::int into v_limit
  from public.integrations where workspace_id = v_ws and provider = 'gapi';

  perform public.dblink_connect('m31_c1', 'dbname=postgres user=postgres');
  perform public.dblink_connect('m31_c2', 'dbname=postgres user=postgres');

  perform public.dblink_send_query('m31_c1', 'select public.enqueue_due_agent_calls(5, ''2026-12-24 05:00:00+00''::timestamptz)');
  perform public.dblink_send_query('m31_c2', 'select public.enqueue_due_agent_calls(5, ''2026-12-24 05:00:00+00''::timestamptz)');
  perform * from public.dblink_get_result('m31_c1') as t(res int);
  perform * from public.dblink_get_result('m31_c1') as t(res text);
  perform * from public.dblink_get_result('m31_c2') as t(res int);
  perform * from public.dblink_get_result('m31_c2') as t(res text);

  perform public.dblink_disconnect('m31_c1');
  perform public.dblink_disconnect('m31_c2');

  select count(*) into v_cnt from public.agent_calls where workspace_id = v_ws;
  if v_cnt <> v_limit then
    raise exception 'SMOKE_M36_FAIL: dblink_parallel_daily_limit_one_slot da % ta qator ochildi (% kutilgan)', v_cnt, v_limit;
  end if;

  raise notice 'SMOKE_M36_DBLINK_OK';
end $$;

-- Cleanup dblink seed
delete from public.outbox where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.order_events where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.agent_calls where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.orders where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.integrations where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.customers where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.funnels where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.products where workspace_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
delete from public.workspaces where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31';
