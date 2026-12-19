-- M16 SQL smoke test: apply_fulfillment_action, ikki marta bosish (arm), cash to'lov, CAPI Purchase, fulfillment_metrics
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws1 uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_lead record;
  v_o_cod uuid;
  v_o_pre uuid;
  v_o_full uuid;
  v_o_ret uuid;
  v_o_new uuid;
  v_o_atmos uuid;
  v_o_stuck uuid;
  v_res record;
  v_tg_res record;
  v_ord public.orders%rowtype;
  v_cnt int;
  v_sum bigint;
  v_fm jsonb;
  v_capi_payload jsonb;
begin
  -- Seed
  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values
    (v_ws1, 'M16 Shop 1', 'm16-s1-' || substr(v_ws1::text, 1, 8), -10016001),
    (v_ws2, 'M16 Shop 2', 'm16-s2-' || substr(v_ws2::text, 1, 8), -10016002);

  insert into public.products (id, workspace_id, name) values (v_prod1, v_ws1, 'M16 Prod');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun1, v_ws1, v_prod1, 'm16-f1-' || substr(v_fun1::text, 1, 8), 'active', 20000000, 3000000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off1, v_ws1, v_fun1, '1 dona', 1, 20000000, true, 0);

  -- 1) COD buyurtma: confirmed -> ship -> deliver(arm) -> deliver
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_cod_' || v_ws1::text, 'tok_cod_' || v_ws1::text, 'Ali', '998901112233');
  v_o_cod := v_lead.order_id;
  update public.orders set stage = 'placed', payment_method = 'cod', placed_at = now() where id = v_o_cod;
  perform 1 from public.apply_telegram_action(v_ws1, v_o_cod, 'confirm', 'telegram:Op1', 960001);

  -- new -> ship rad etiladi (v_o_new)
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_new_' || v_ws1::text, 'tok_new_' || v_ws1::text, 'Vali', '998901112234');
  v_o_new := v_lead.order_id;
  update public.orders set stage = 'placed', payment_method = 'cod', placed_at = now() where id = v_o_new;
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_new, 'ship', 'telegram:Op1', 1001, 960002);
  if v_res.changed or v_res.armed then
    raise exception 'SMOKE_M16_FAIL: new -> ship o''zgarmasligi kerak';
  end if;

  -- confirmed -> deliver rad etiladi va arm yozilmaydi
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'deliver', 'telegram:Op1', 1001, 960003);
  if v_res.changed or v_res.armed then
    raise exception 'SMOKE_M16_FAIL: confirmed -> deliver arm bo''lmasligi kerak';
  end if;

  -- confirmed -> ship
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'ship', 'telegram:Op1', 1001, 960004);
  if not v_res.changed or v_res.to_status <> 'shipped' then
    raise exception 'SMOKE_M16_FAIL: confirmed -> ship ishlamadi';
  end if;

  -- shipped -> cancel rad etiladi
  select * into v_tg_res from public.apply_telegram_action(v_ws1, v_o_cod, 'cancel', 'telegram:Op1', 960005, 'other');
  raise exception 'SMOKE_M16_FAIL: shipped -> cancel INVALID_TRANSITION ko''tarishi kerak';
exception when sqlstate '22023' then
  -- kutilgan INVALID_TRANSITION
  null;
end $$;

do $$
declare
  v_ws1 uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_lead record;
  v_o_cod uuid;
  v_o_pre uuid;
  v_o_full uuid;
  v_o_ret uuid;
  v_o_atmos uuid;
  v_o_stuck uuid;
  v_res record;
  v_ord public.orders%rowtype;
  v_cnt int;
  v_sum bigint;
  v_fm jsonb;
  v_capi_payload jsonb;
begin
  -- Oldingi smoke test yozuvlarini davrdan chiqarish (tranzaksiya rollback bo'ladi)
  update public.orders set created_at = now() - interval '48 hours', shipped_at = null;

  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values
    (v_ws1, 'M16 Shop A', 'm16-a-' || substr(v_ws1::text, 1, 8), -10016101),
    (v_ws2, 'M16 Shop B', 'm16-b-' || substr(v_ws2::text, 1, 8), -10016102);

  insert into public.products (id, workspace_id, name) values (v_prod1, v_ws1, 'M16 Prod');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun1, v_ws1, v_prod1, 'm16-fa-' || substr(v_fun1::text, 1, 8), 'active', 20000000, 3000000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off1, v_ws1, v_fun1, '1 dona', 1, 20000000, true, 0);

  -- 1) COD buyurtma: confirmed -> ship -> deliver(arm) -> boshqa tg_id(arm) -> 31s eski arm -> bir xil tg_id(deliver)
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_c_' || v_ws1::text, 'tok_c_' || v_ws1::text, 'Ali', '998901112235');
  v_o_cod := v_lead.order_id;
  update public.orders set stage = 'placed', payment_method = 'cod', fulfillment_status = 'confirmed', placed_at = now() where id = v_o_cod;

  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'ship', 'telegram:Op1', 1001, 960101);
  if not v_res.changed or v_res.to_status <> 'shipped' then
    raise exception 'SMOKE_M16_FAIL: ship ishlamadi';
  end if;

  -- 1-bosish: armed=true, outbox qo'shilmaydi
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'deliver', 'telegram:Op1', 1001, 960102);
  if v_res.changed or not v_res.armed then
    raise exception 'SMOKE_M16_FAIL: 1-bosish armed=true bo''lishi kerak';
  end if;
  if exists (select 1 from public.outbox where order_id = v_o_cod and dedupe_key = 'tg:edit:delivered:' || v_o_cod::text) then
    raise exception 'SMOKE_M16_FAIL: arm paytida outbox yozilmasligi kerak';
  end if;

  -- Takroriy update_id -> duplicate=true
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'deliver', 'telegram:Op1', 1001, 960102);
  if not v_res.duplicate or v_res.changed then
    raise exception 'SMOKE_M16_FAIL: duplicate update_id ishlamadi';
  end if;

  -- Boshqa tg_id -> yana armed=true
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'deliver', 'telegram:Op2', 1002, 960103);
  if v_res.changed or not v_res.armed then
    raise exception 'SMOKE_M16_FAIL: boshqa tg_id uchun yana armed=true bo''lishi kerak';
  end if;

  -- 31 soniyadan eski arm -> yana armed=true
  update public.order_events
  set created_at = now() - interval '31 seconds'
  where order_id = v_o_cod and type = 'telegram_action';

  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'deliver', 'telegram:Op1', 1001, 960104);
  if v_res.changed or not v_res.armed then
    raise exception 'SMOKE_M16_FAIL: 31s eski arm yana armed=true bo''lishi kerak';
  end if;

  -- 2-bosish (30s ichida, bir xil tg_id=1001) -> delivered!
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'deliver', 'telegram:Op1', 1001, 960105);
  if not v_res.changed or v_res.armed or v_res.to_status <> 'delivered' or v_res.payment_status <> 'paid' then
    raise exception 'SMOKE_M16_FAIL: 2-bosish deliver bajarilmadi';
  end if;

  select * into v_ord from public.orders where id = v_o_cod;
  if v_ord.paid_tiyin <> v_ord.total_tiyin or v_ord.cod_tiyin <> 0 or v_ord.delivered_at is null then
    raise exception 'SMOKE_M16_FAIL: deliver dan keyin paid_tiyin/cod_tiyin noto''g''ri';
  end if;

  select count(*), coalesce(sum(amount_tiyin), 0) into v_cnt, v_sum
  from public.payments where order_id = v_o_cod and provider = 'cash' and state = 'paid';
  if v_cnt <> 1 or v_sum <> v_ord.total_tiyin then
    raise exception 'SMOKE_M16_FAIL: bitta cash to''lov kutilgan, cnt=%, sum=%', v_cnt, v_sum;
  end if;

  select count(*) into v_cnt from public.outbox where order_id = v_o_cod and dedupe_key = 'capi:Purchase:' || v_o_cod::text;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M16_FAIL: capi:Purchase bitta bo''lishi kerak, cnt=%', v_cnt;
  end if;
  select payload into v_capi_payload from public.outbox where order_id = v_o_cod and dedupe_key = 'capi:Purchase:' || v_o_cod::text;
  if v_capi_payload ->> 'payment_method' <> 'cod' or (v_capi_payload ->> 'event_time')::bigint <> extract(epoch from v_ord.delivered_at)::bigint then
    raise exception 'SMOKE_M16_FAIL: capi payload noto''g''ri: %', v_capi_payload;
  end if;

  -- delivered -> return o'zgarmaydi
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_cod, 'return', 'admin:a@sellera.uz', null, null);
  if v_res.changed or v_res.armed then
    raise exception 'SMOKE_M16_FAIL: delivered -> return o''zgarmasligi kerak';
  end if;

  -- 2) Predoplata (partially_paid) buyurtma: cash = qoldiq, jami = total
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_pre_' || v_ws1::text, 'tok_pre_' || v_ws1::text, 'Vali', '998901112236');
  v_o_pre := v_lead.order_id;
  update public.orders
  set stage = 'placed', payment_method = 'atmos_prepay', payment_status = 'partially_paid',
      prepay_tiyin = 5000000, paid_tiyin = 5000000, fulfillment_status = 'shipped', shipped_at = now(), placed_at = now()
  where id = v_o_pre;

  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_pre, 'deliver', 'admin:a@sellera.uz', null, null);
  if not v_res.changed or v_res.payment_status <> 'paid' then
    raise exception 'SMOKE_M16_FAIL: predoplata deliver ishlamadi';
  end if;
  select count(*), coalesce(sum(amount_tiyin), 0) into v_cnt, v_sum
  from public.payments where order_id = v_o_pre and provider = 'cash';
  if v_cnt <> 1 or v_sum <> 18000000 then
    raise exception 'SMOKE_M16_FAIL: predoplata qoldiq 18000000 kutilgan, keldi %', v_sum;
  end if;

  -- 3) To'liq onlayn paid buyurtma: yangi cash to'lov yaratilmaydi, Purchase dublikati yo'q
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_full_' || v_ws1::text, 'tok_full_' || v_ws1::text, 'Soli', '998901112237');
  v_o_full := v_lead.order_id;
  update public.orders
  set stage = 'placed', payment_method = 'atmos_full', payment_status = 'paid',
      paid_tiyin = total_tiyin, fulfillment_status = 'shipped', shipped_at = now(), placed_at = now()
  where id = v_o_full;
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values (v_ws1, 'capi.send', v_o_full, jsonb_build_object('order_id', v_o_full, 'event_name', 'Purchase'), 'capi:Purchase:' || v_o_full::text);

  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_full, 'deliver', 'admin:a@sellera.uz', null, null);
  if not v_res.changed then
    raise exception 'SMOKE_M16_FAIL: full paid deliver ishlamadi';
  end if;
  if exists (select 1 from public.payments where order_id = v_o_full and provider = 'cash') then
    raise exception 'SMOKE_M16_FAIL: full paid buyurtmada cash to''lov yaratilmasligi kerak';
  end if;
  select count(*) into v_cnt from public.outbox where order_id = v_o_full and dedupe_key = 'capi:Purchase:' || v_o_full::text;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M16_FAIL: full paid Purchase dublikat bo''lmasligi kerak';
  end if;

  -- 4) return amali
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_ret_' || v_ws1::text, 'tok_ret_' || v_ws1::text, 'Karim', '998901112238');
  v_o_ret := v_lead.order_id;
  update public.orders set stage = 'placed', payment_method = 'cod', fulfillment_status = 'shipped', shipped_at = now(), placed_at = now() where id = v_o_ret;
  select * into v_res from public.apply_fulfillment_action(v_ws1, v_o_ret, 'return', 'admin:a@sellera.uz', null, null);
  if not v_res.changed or v_res.to_status <> 'returned' then
    raise exception 'SMOKE_M16_FAIL: return ishlamadi';
  end if;
  if exists (select 1 from public.outbox where order_id = v_o_ret and topic = 'capi.send' and payload ->> 'event_name' = 'Purchase') then
    raise exception 'SMOKE_M16_FAIL: return da capi.send Purchase bo''lmasligi kerak';
  end if;

  -- 5) >14 kun shipped buyurtma
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_st_' || v_ws1::text, 'tok_st_' || v_ws1::text, 'Stuck', '998901112239');
  v_o_stuck := v_lead.order_id;
  update public.orders set stage = 'placed', payment_method = 'cod', fulfillment_status = 'shipped', shipped_at = now() - interval '15 days', placed_at = now() where id = v_o_stuck;

  -- 6) fulfillment_metrics: 3 delivered (cod, atmos_prepay, atmos_full), 1 returned (cod), 1 shipped_over_14d -> vykup = 0.75
  v_fm := public.fulfillment_metrics(v_ws1, now() - interval '1 day', now() + interval '1 day');
  if (v_fm ->> 'delivered')::int <> 3 or (v_fm ->> 'returned')::int <> 1 or (v_fm ->> 'shipped')::int <> 1 then
    raise exception 'SMOKE_M16_FAIL: fulfillment_metrics sonlari noto''g''ri: %', v_fm;
  end if;
  if (v_fm ->> 'vykup_rate')::numeric <> 0.75 then
    raise exception 'SMOKE_M16_FAIL: vykup_rate=0.75 kutilgan, keldi %', v_fm ->> 'vykup_rate';
  end if;
  if (v_fm ->> 'shipped_over_14d')::int <> 1 then
    raise exception 'SMOKE_M16_FAIL: shipped_over_14d=1 kutilgan, keldi %', v_fm ->> 'shipped_over_14d';
  end if;
  if ((v_fm -> 'by_method' -> 'cod') ->> 'delivered')::int <> 1 or ((v_fm -> 'by_method' -> 'cod') ->> 'returned')::int <> 1 then
    raise exception 'SMOKE_M16_FAIL: by_method.cod noto''g''ri: %', v_fm -> 'by_method';
  end if;

  -- 7) Atmos created to'lov bor -> PAYMENT_IN_PROGRESS
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm16_atm_' || v_ws1::text, 'tok_atm_' || v_ws1::text, 'Atm', '998901112240');
  v_o_atmos := v_lead.order_id;
  update public.orders set stage = 'placed', payment_method = 'cod', fulfillment_status = 'shipped', shipped_at = now(), placed_at = now() where id = v_o_atmos;
  insert into public.payments (workspace_id, order_id, provider, kind, amount_tiyin, state)
  values (v_ws1, v_o_atmos, 'atmos', 'full', 23000000, 'created');

  begin
    perform 1 from public.apply_fulfillment_action(v_ws1, v_o_atmos, 'deliver', 'admin:a@sellera.uz', null, null);
    raise exception 'SMOKE_M16_FAIL: Atmos created bo''lganda PAYMENT_IN_PROGRESS ko''tarishi kerak';
  exception when sqlstate 'P0001' then
    null;
  end;

  -- 8) Boshqa workspace -> ORDER_NOT_FOUND
  begin
    perform 1 from public.apply_fulfillment_action(v_ws2, v_o_cod, 'ship', 'admin:a@sellera.uz', null, null);
    raise exception 'SMOKE_M16_FAIL: boshqa workspace uchun ORDER_NOT_FOUND ko''tarishi kerak';
  exception when sqlstate 'P0002' then
    null;
  end;

  -- 9) p_actor_tg_id is null va p_actor 'admin:' emas -> INVALID_FULFILLMENT_ACTION
  begin
    perform 1 from public.apply_fulfillment_action(v_ws1, v_o_atmos, 'return', 'system', null, null);
    raise exception 'SMOKE_M16_FAIL: admin: bo''lmasa INVALID_FULFILLMENT_ACTION ko''tarishi kerak';
  exception when sqlstate '22023' then
    null;
  end;

  -- 10) anon/authenticated EXECUTE = false
  if has_function_privilege('anon', 'public.apply_fulfillment_action(uuid,uuid,text,text,bigint,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.apply_fulfillment_action(uuid,uuid,text,text,bigint,bigint)', 'EXECUTE') then
    raise exception 'SMOKE_M16_FAIL: anon/authenticated apply_fulfillment_action ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.fulfillment_metrics(uuid,timestamptz,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fulfillment_metrics(uuid,timestamptz,timestamptz)', 'EXECUTE') then
    raise exception 'SMOKE_M16_FAIL: anon/authenticated fulfillment_metrics ni chaqira oladi';
  end if;
end $$;

rollback;
