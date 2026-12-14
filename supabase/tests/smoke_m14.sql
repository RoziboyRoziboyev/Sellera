-- M14 SQL smoke test: outbox_complete.done_at, pilot_metrics, workspace izolyatsiyasi, B-qism
\set ON_ERROR_STOP on

do $$
declare
  v_ws1 uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_prod2 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_fun2 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_off2 uuid := gen_random_uuid();

  v_o_deliv uuid;
  v_o_lost_old uuid;
  v_o_pending uuid;
  v_o_dead uuid;
  v_o_ab_ok uuid;
  v_o_ab_over uuid;
  v_o_ab_pay uuid;
  v_o_old_unknown uuid;
  v_o_ws2 uuid;

  v_ob_id bigint;
  v_done_at timestamptz;
  v_res1 jsonb;
  v_res_all jsonb;
  v_from timestamptz := now() - interval '2 days';
  v_to timestamptz := now() + interval '1 hour';
  v_lead record;
begin
  -- 1) Ikkita workspace seed
  insert into public.workspaces (id, name, slug) values
    (v_ws1, 'M14 WS1', 'm14-ws1-' || substr(v_ws1::text, 1, 8)),
    (v_ws2, 'M14 WS2', 'm14-ws2-' || substr(v_ws2::text, 1, 8));

  insert into public.products (id, workspace_id, name) values
    (v_prod1, v_ws1, 'P1'),
    (v_prod2, v_ws2, 'P2');

  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin, payment_wait_sec) values
    (v_fun1, v_ws1, v_prod1, 'm14-f1-' || substr(v_ws1::text, 1, 8), 'active', 10000000, 0, 900),
    (v_fun2, v_ws2, v_prod2, 'm14-f2-' || substr(v_ws2::text, 1, 8), 'active', 10000000, 0, 900);

  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort) values
    (v_off1, v_ws1, v_fun1, '1 dona', 1, 10000000, true, 0),
    (v_off2, v_ws2, v_fun2, '1 dona', 1, 10000000, true, 0);

  -- 2) outbox_complete done_at ni to'ldiradi, outbox_fail to'ldirmaydi
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_1_' || v_ws1::text, 'tok_m14_1_' || v_ws1::text, 'Ali', '998901110001'
  );
  v_o_deliv := v_lead.order_id;
  update public.orders set telegram_message_id = 101, placed_at = now(), payment_method = 'cod', stage = 'placed' where id = v_o_deliv;

  select id into v_ob_id from public.outbox where dedupe_key = 'tg:new:' || v_o_deliv::text;
  perform public.outbox_fail(v_ob_id, 'temp err', 60, true, false);
  select done_at into v_done_at from public.outbox where id = v_ob_id;
  if v_done_at is not null then
    raise exception 'SMOKE_M14_FAIL: outbox_fail done_at ni to''ldirmasligi kerak';
  end if;

  perform public.outbox_complete(v_ob_id, null);
  select done_at into v_done_at from public.outbox where id = v_ob_id;
  if v_done_at is null then
    raise exception 'SMOKE_M14_FAIL: outbox_complete done_at ni to''ldirmadi';
  end if;

  -- 3) 6 daq oldingi xabarsiz lid (lost)
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_2_' || v_ws1::text, 'tok_m14_2_' || v_ws1::text, 'Vali', '998901110002'
  );
  v_o_lost_old := v_lead.order_id;
  update public.orders set created_at = now() - interval '6 minutes' where id = v_o_lost_old;

  -- 4) 1 daq oldingi xabarsiz lid (pending)
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_3_' || v_ws1::text, 'tok_m14_3_' || v_ws1::text, 'Gani', '998901110003'
  );
  v_o_pending := v_lead.order_id;
  update public.orders set created_at = now() - interval '1 minute' where id = v_o_pending;

  -- 5) dead outbox'li lid (lost)
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_4_' || v_ws1::text, 'tok_m14_4_' || v_ws1::text, 'Soli', '998901110004'
  );
  v_o_dead := v_lead.order_id;
  update public.outbox set status = 'dead', last_error = 'chat not found', attempts = 8 where dedupe_key = 'tg:new:' || v_o_dead::text;

  -- 6) Lead abandon 200s (limit 240s ichida) va 300s (over_limit) + placed atmos_full
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_5_' || v_ws1::text, 'tok_m14_5_' || v_ws1::text, 'Ab1', '998901110005'
  );
  v_o_ab_ok := v_lead.order_id;
  update public.orders set telegram_message_id = 105, created_at = now() - interval '10 minutes', abandoned_at = now() - interval '7 minutes', stage = 'placed', placed_at = now(), payment_method = 'atmos_full' where id = v_o_ab_ok;
  insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor) values
    (v_ws1, v_o_ab_ok, 'stage', 'lead_captured', 'abandoned', 'system');
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, status, done_at) values
    (v_ws1, 'telegram.edit', v_o_ab_ok, jsonb_build_object('order_id', v_o_ab_ok, 'stage', 'abandoned'), 'tg:edit:ab:ok:' || v_o_ab_ok::text, 'done', (select created_at + interval '200 seconds' from public.orders where id = v_o_ab_ok));

  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_6_' || v_ws1::text, 'tok_m14_6_' || v_ws1::text, 'Ab2', '998901110006'
  );
  v_o_ab_over := v_lead.order_id;
  update public.orders set telegram_message_id = 106, created_at = now() - interval '10 minutes', abandoned_at = now() - interval '5 minutes', stage = 'abandoned' where id = v_o_ab_over;
  insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor) values
    (v_ws1, v_o_ab_over, 'stage', 'checkout_opened', 'abandoned', 'system');
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, status, done_at) values
    (v_ws1, 'telegram.edit', v_o_ab_over, jsonb_build_object('order_id', v_o_ab_over, 'stage', 'abandoned'), 'tg:edit:ab:over:' || v_o_ab_over::text, 'done', (select created_at + interval '300 seconds' from public.orders where id = v_o_ab_over));

  -- 7) Payment abandon
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_7_' || v_ws1::text, 'tok_m14_7_' || v_ws1::text, 'AbPay', '998901110007'
  );
  v_o_ab_pay := v_lead.order_id;
  update public.orders set telegram_message_id = 107, created_at = now() - interval '25 minutes', payment_started_at = now() - interval '20 minutes', abandoned_at = now() - interval '5 minutes', stage = 'abandoned' where id = v_o_ab_pay;
  insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor) values
    (v_ws1, v_o_ab_pay, 'stage', 'payment_started', 'abandoned', 'system');
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key, status, done_at) values
    (v_ws1, 'telegram.edit', v_o_ab_pay, jsonb_build_object('order_id', v_o_ab_pay, 'stage', 'abandoned'), 'tg:edit:ab:pay:' || v_o_ab_pay::text, 'done', (select payment_started_at + interval '920 seconds' from public.orders where id = v_o_ab_pay));

  -- 8) done_at siz eski yozuv (unknown)
  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'idemp_m14_8_' || v_ws1::text, 'tok_m14_8_' || v_ws1::text, 'Old', '998901110008'
  );
  v_o_old_unknown := v_lead.order_id;
  update public.orders set telegram_message_id = 108 where id = v_o_old_unknown;
  update public.outbox set status = 'done', done_at = null where dedupe_key = 'tg:new:' || v_o_old_unknown::text;

  -- 9) Ikkinchi workspace buyurtmasi (v_ws1 natijasiga tushmasligi kerak)
  select * into v_lead from public.create_lead_order(
    v_ws2, v_fun2, v_off2, 'idemp_m14_9_' || v_ws2::text, 'tok_m14_9_' || v_ws2::text, 'WS2', '998901110009'
  );
  v_o_ws2 := v_lead.order_id;
  update public.orders set created_at = now() - interval '10 minutes' where id = v_o_ws2;

  -- v_ws1 tekshiruvi
  v_res1 := public.pilot_metrics(v_ws1, v_from, v_to);
  if (v_res1 ->> 'leads')::int <> 8 then
    raise exception 'SMOKE_M14_FAIL: ws1 leads kutilgan 8, keldi %', v_res1 ->> 'leads';
  end if;
  if (v_res1 ->> 'tg_lost')::int <> 2 then
    raise exception 'SMOKE_M14_FAIL: ws1 tg_lost kutilgan 2, keldi %', v_res1 ->> 'tg_lost';
  end if;
  if (v_res1 ->> 'tg_pending')::int <> 1 then
    raise exception 'SMOKE_M14_FAIL: ws1 tg_pending kutilgan 1, keldi %', v_res1 ->> 'tg_pending';
  end if;
  if (v_res1 #>> '{lead_tg_sec,unknown}')::int <> 1 then
    raise exception 'SMOKE_M14_FAIL: lead_tg_sec.unknown kutilgan 1, keldi %', v_res1 #>> '{lead_tg_sec,unknown}';
  end if;
  if (v_res1 #>> '{abandon,lead,over_limit}')::int <> 1 then
    raise exception 'SMOKE_M14_FAIL: abandon.lead.over_limit kutilgan 1, keldi %', v_res1 #>> '{abandon,lead,over_limit}';
  end if;
  if (v_res1 #>> '{abandon,payment,n}')::int <> 1 then
    raise exception 'SMOKE_M14_FAIL: abandon.payment.n kutilgan 1, keldi %', v_res1 #>> '{abandon,payment,n}';
  end if;
  if (v_res1 ->> 'online_share_pct')::numeric <> 50.0 then
    raise exception 'SMOKE_M14_FAIL: online_share_pct kutilgan 50.0, keldi %', v_res1 ->> 'online_share_pct';
  end if;

  -- p_workspace_id = null -> ikkala workspace yig'indisi (ws1=8 + ws2=1 = 9)
  v_res_all := public.pilot_metrics(null, v_from, v_to);
  if (v_res_all ->> 'leads')::int < 9 then
    raise exception 'SMOKE_M14_FAIL: null workspace leads >= 9 bo''lishi kerak, keldi %', v_res_all ->> 'leads';
  end if;
  if (v_res_all ->> 'tg_lost')::int < 3 then
    raise exception 'SMOKE_M14_FAIL: null workspace tg_lost >= 3 bo''lishi kerak, keldi %', v_res_all ->> 'tg_lost';
  end if;

  -- 10) INVALID_PERIOD
  begin
    perform public.pilot_metrics(v_ws1, v_to, v_from);
    raise exception 'SMOKE_M14_FAIL: teskari davr xato berishi kerak';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.pilot_metrics(v_ws1, now() - interval '93 days', now());
    raise exception 'SMOKE_M14_FAIL: 93 kun xato berishi kerak';
  exception when sqlstate '22023' then null;
  end;

  -- 11) B-qism: NULL p_total_tiyin va start_payment('full', prepay=100) -> PRICE_MISMATCH
  begin
    perform * from public.place_cod_order(v_ws1, v_o_pending, 'T', 'C', null, null, 0, 0, null);
    raise exception 'SMOKE_M14_FAIL: NULL total o''tmasligi kerak';
  exception when sqlstate 'P0001' then null;
  end;

  begin
    perform * from public.start_payment(v_ws1, v_o_pending, 'full', 10000000, 0, 0, 10000000, 100);
    raise exception 'SMOKE_M14_FAIL: full prepay=100 o''tmasligi kerak';
  exception when sqlstate 'P0001' then null;
  end;

  -- 12) anon/authenticated huquqlari = false
  if has_function_privilege('anon', 'public.pilot_metrics(uuid,timestamptz,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.pilot_metrics(uuid,timestamptz,timestamptz)', 'EXECUTE') then
    raise exception 'SMOKE_M14_FAIL: anon/authenticated pilot_metrics ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.outbox_complete(bigint,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.outbox_complete(bigint,text)', 'EXECUTE') then
    raise exception 'SMOKE_M14_FAIL: anon/authenticated outbox_complete ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.place_cod_order(uuid,uuid,text,text,text,text,bigint,bigint,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.place_cod_order(uuid,uuid,text,text,text,text,bigint,bigint,bigint)', 'EXECUTE') then
    raise exception 'SMOKE_M14_FAIL: anon/authenticated place_cod_order ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.start_payment(uuid,uuid,text,bigint,bigint,bigint,bigint,bigint,text,text,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.start_payment(uuid,uuid,text,bigint,bigint,bigint,bigint,bigint,text,text,text,text)', 'EXECUTE') then
    raise exception 'SMOKE_M14_FAIL: anon/authenticated start_payment ni chaqira oladi';
  end if;
end $$;
