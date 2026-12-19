-- M25 SQL smoke test: operator confirm -> COD placed, payment_started, paid_tiyin, poyga, ship->deliver, enqueue_ops_alert p_action
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ver int;
  v_ws1 uuid := gen_random_uuid();
  v_ws_slug text := 'm25-s1-' || substr(v_ws1::text, 1, 8);
  v_prod1 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_lead record;
  v_o_lead uuid;
  v_o_checkout uuid;
  v_o_abandoned uuid;
  v_o_pay uuid;
  v_o_partial uuid;
  v_o_placed uuid;
  v_o_race uuid;
  v_o_alert_confirm uuid;
  v_o_alert_default uuid;
  v_ord public.orders%rowtype;
  v_res record;
  v_ful record;
  v_cod_res record;
  v_cnt int;
  v_evt record;
  v_payload jsonb;
  v_added boolean;
  v_orig_total bigint;
  v_orig_method text;
begin
  -- 1) Schema versiya va huquqlar
  select public.schema_version() into v_ver;
  if v_ver < 20 then
    raise exception 'SMOKE_M25_FAIL: schema_version() >= 20 kutilgan, keldi %', v_ver;
  end if;

  if has_function_privilege('anon', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') then
    raise exception 'SMOKE_M25_FAIL: anon/authenticated apply_telegram_action EXECUTE huquqiga ega';
  end if;
  if not has_function_privilege('service_role', 'public.apply_telegram_action(uuid,uuid,text,text,bigint,text)', 'EXECUTE') then
    raise exception 'SMOKE_M25_FAIL: service_role apply_telegram_action EXECUTE huquqiga ega emas';
  end if;

  if to_regprocedure('public.enqueue_ops_alert(uuid,uuid,text)') is not null then
    raise exception 'SMOKE_M25_FAIL: eski 3-parametrli enqueue_ops_alert hali mavjud';
  end if;
  if has_function_privilege('anon', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE') then
    raise exception 'SMOKE_M25_FAIL: anon/authenticated enqueue_ops_alert EXECUTE huquqiga ega';
  end if;
  if not has_function_privilege('service_role', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE') then
    raise exception 'SMOKE_M25_FAIL: service_role enqueue_ops_alert EXECUTE huquqiga ega emas';
  end if;

  -- Seed (200 000 so'm + 30 000 so'm yetkazish = 230 000 so'm = 23000000 tiyin)
  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values (v_ws1, 'M25 Shop', v_ws_slug, -10025001);
  insert into public.products (id, workspace_id, name) values (v_prod1, v_ws1, 'M25 Prod');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun1, v_ws1, v_prod1, 'm25-f1-' || substr(v_fun1::text, 1, 8), 'active', 20000000, 3000000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off1, v_ws1, v_fun1, '1 dona', 1, 20000000, true, 0);

  -- Lidlar yaratish
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_lead_' || v_ws1::text, 'm25_tok_lead_' || v_ws1::text, 'Ali', '998901250001');
  v_o_lead := v_lead.order_id;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_chk_' || v_ws1::text, 'm25_tok_chk_' || v_ws1::text, 'Vali', '998901250002');
  v_o_checkout := v_lead.order_id;
  update public.orders set stage = 'checkout_opened' where id = v_o_checkout;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_abn_' || v_ws1::text, 'm25_tok_abn_' || v_ws1::text, 'Soli', '998901250003');
  v_o_abandoned := v_lead.order_id;
  update public.orders set stage = 'abandoned', abandoned_at = now() where id = v_o_abandoned;

  -- Voronka va paket narxini lidlardan KEYIN o'zgartirish — confirm qotirilgan narxni ishlatishi shart
  update public.funnels set price_tiyin = 99900000, delivery_fee_tiyin = 9900000 where id = v_fun1;
  update public.funnel_offers set price_tiyin = 99900000 where id = v_off1;

  -- 2) lead_captured, checkout_opened, abandoned -> confirm
  for v_res in
    select * from (
      values
        (v_o_lead, 'lead_captured', 925001::bigint),
        (v_o_checkout, 'checkout_opened', 925002::bigint),
        (v_o_abandoned, 'abandoned', 925003::bigint)
    ) as t(oid, old_stage, upd_id)
  loop
    select * into v_ful from public.apply_telegram_action(v_ws1, v_res.oid, 'confirm', 'telegram:Op1', v_res.upd_id);
    if not v_ful.changed or v_ful.duplicate or v_ful.to_status <> 'confirmed' or v_ful.stage <> 'placed' then
      raise exception 'SMOKE_M25_FAIL: % -> confirm noto''g''ri natija: %', v_res.old_stage, v_ful;
    end if;

    select * into v_ord from public.orders where id = v_res.oid;
    if v_ord.stage <> 'placed'
       or v_ord.payment_method <> 'cod'
       or v_ord.placed_at is null
       or v_ord.fulfillment_status <> 'confirmed'
       or v_ord.confirmed_at is null
       or v_ord.subtotal_tiyin <> 20000000
       or v_ord.delivery_fee_tiyin <> 3000000
       or v_ord.discount_tiyin <> 0
       or v_ord.prepay_tiyin <> 0
       or v_ord.total_tiyin <> 23000000
       or v_ord.cod_tiyin <> 23000000 then
      raise exception 'SMOKE_M25_FAIL: % -> confirm buyurtma maydonlari xato: stage=%, method=%, total=%, cod=%',
        v_res.old_stage, v_ord.stage, v_ord.payment_method, v_ord.total_tiyin, v_ord.cod_tiyin;
    end if;

    select * into v_evt
    from public.order_events
    where order_id = v_res.oid and type = 'stage' and to_value = 'placed';
    if not found
       or v_evt.from_value <> v_res.old_stage
       or v_evt.data ->> 'via' <> 'operator'
       or v_evt.data ->> 'payment_method' <> 'cod'
       or (v_evt.data ->> 'total_tiyin')::bigint <> 23000000 then
      raise exception 'SMOKE_M25_FAIL: % -> stage hodisasi noto''g''ri: %', v_res.old_stage, v_evt;
    end if;

    select count(*) into v_cnt
    from public.order_events
    where order_id = v_res.oid and type = 'fulfillment' and to_value = 'confirmed';
    if v_cnt <> 1 then
      raise exception 'SMOKE_M25_FAIL: % -> fulfillment confirmed hodisasi soni %', v_res.old_stage, v_cnt;
    end if;

    select count(*) into v_cnt
    from public.outbox
    where order_id = v_res.oid and dedupe_key in ('tg:edit:confirmed:' || v_res.oid::text, 'crm:upd:confirmed:' || v_res.oid::text);
    if v_cnt <> 2 then
      raise exception 'SMOKE_M25_FAIL: % -> tg:edit/crm:upd outbox soni 2 kutilgan, keldi %', v_res.old_stage, v_cnt;
    end if;

    -- 🚨 telegram.reply va capi.send yozilmasligi shart
    select count(*) into v_cnt
    from public.outbox
    where order_id = v_res.oid and topic in ('telegram.reply', 'capi.send') and dedupe_key <> 'capi:Lead:' || v_res.oid::text;
    if v_cnt <> 0 then
      raise exception 'SMOKE_M25_FAIL: % -> kutilmagan telegram.reply/capi.send outbox soni %', v_res.old_stage, v_cnt;
    end if;
  end loop;

  -- 3) Takroriy update_id -> duplicate
  select * into v_ful from public.apply_telegram_action(v_ws1, v_o_abandoned, 'confirm', 'telegram:Op1', 925003);
  if v_ful.changed or not v_ful.duplicate then
    raise exception 'SMOKE_M25_FAIL: takroriy update_id duplicate qaytarmadi: %', v_ful;
  end if;

  -- 4) To'liq zanjir: abandoned -> confirmed -> ship -> deliver(arm) -> deliver (cash to'lov + CAPI Purchase)
  select * into v_ful from public.apply_fulfillment_action(v_ws1, v_o_abandoned, 'ship', 'telegram:Op1', 2001, 925010);
  if not v_ful.changed or v_ful.to_status <> 'shipped' then
    raise exception 'SMOKE_M25_FAIL: abandoned confirm -> ship ishlamadi: %', v_ful;
  end if;

  select * into v_ful from public.apply_fulfillment_action(v_ws1, v_o_abandoned, 'deliver', 'telegram:Op1', 2001, 925011);
  if v_ful.changed or not v_ful.armed then
    raise exception 'SMOKE_M25_FAIL: deliver arm ishlamadi: %', v_ful;
  end if;

  select * into v_ful from public.apply_fulfillment_action(v_ws1, v_o_abandoned, 'deliver', 'telegram:Op1', 2001, 925012);
  if not v_ful.changed or v_ful.to_status <> 'delivered' then
    raise exception 'SMOKE_M25_FAIL: deliver ishlamadi: %', v_ful;
  end if;

  select * into v_ord from public.orders where id = v_o_abandoned;
  if v_ord.payment_status <> 'paid' or v_ord.paid_tiyin <> 23000000 or v_ord.cod_tiyin <> 0 then
    raise exception 'SMOKE_M25_FAIL: delivered to''lov holati xato: status=%, paid=%, cod=%',
      v_ord.payment_status, v_ord.paid_tiyin, v_ord.cod_tiyin;
  end if;

  select count(*) into v_cnt
  from public.payments
  where order_id = v_o_abandoned and provider = 'cash' and amount_tiyin = 23000000;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M25_FAIL: cash to''lov yozuvi topilmadi';
  end if;

  select count(*) into v_cnt
  from public.outbox
  where order_id = v_o_abandoned and dedupe_key = 'capi:Purchase:' || v_o_abandoned::text;
  if v_cnt <> 1 then
    raise exception 'SMOKE_M25_FAIL: capi:Purchase yozuvi topilmadi';
  end if;

  -- 5) payment_started -> PAYMENT_IN_PROGRESS (55P03), hech narsa o'zgarmaydi
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_pay_' || v_ws1::text, 'm25_tok_pay_' || v_ws1::text, 'Gani', '998901250004');
  v_o_pay := v_lead.order_id;
  update public.orders set stage = 'payment_started' where id = v_o_pay;
  begin
    perform 1 from public.apply_telegram_action(v_ws1, v_o_pay, 'confirm', 'telegram:Op1', 925020);
    raise exception 'SMOKE_M25_FAIL: payment_started confirm PAYMENT_IN_PROGRESS ko''tarishi kerak';
  exception when sqlstate '55P03' then
    if sqlerrm not like '%PAYMENT_IN_PROGRESS%' then
      raise exception 'SMOKE_M25_FAIL: kutilmagan 55P03 xato: %', sqlerrm;
    end if;
  end;
  select * into v_ord from public.orders where id = v_o_pay;
  if v_ord.stage <> 'payment_started' or v_ord.fulfillment_status <> 'new' then
    raise exception 'SMOKE_M25_FAIL: payment_started o''zgarmasligi kerak';
  end if;

  -- 6) abandoned + paid_tiyin > 0 -> ALREADY_PAID_PARTIAL (22023), hech narsa o'zgarmaydi
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_part_' || v_ws1::text, 'm25_tok_part_' || v_ws1::text, 'Karim', '998901250005');
  v_o_partial := v_lead.order_id;
  update public.orders set stage = 'abandoned', paid_tiyin = 10000 where id = v_o_partial;
  begin
    perform 1 from public.apply_telegram_action(v_ws1, v_o_partial, 'confirm', 'telegram:Op1', 925021);
    raise exception 'SMOKE_M25_FAIL: paid_tiyin > 0 confirm ALREADY_PAID_PARTIAL ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%ALREADY_PAID_PARTIAL%' then
      raise exception 'SMOKE_M25_FAIL: kutilmagan 22023 xato: %', sqlerrm;
    end if;
  end;
  select * into v_ord from public.orders where id = v_o_partial;
  if v_ord.stage <> 'abandoned' or v_ord.fulfillment_status <> 'new' then
    raise exception 'SMOKE_M25_FAIL: partial paid buyurtma o''zgarmasligi kerak';
  end if;

  -- 7) placed (eski xatti-harakat: faqat confirmed, stage hodisasi va summa o'zgarmaydi)
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_plc_' || v_ws1::text, 'm25_tok_plc_' || v_ws1::text, 'Laziz', '998901250006');
  v_o_placed := v_lead.order_id;
  update public.orders
  set stage = 'placed', payment_method = 'atmos_full', payment_status = 'paid',
      discount_tiyin = 500000, delivery_fee_tiyin = 0, total_tiyin = 99400000,
      paid_tiyin = 99400000, placed_at = now()
  where id = v_o_placed;
  v_orig_total := 99400000;
  v_orig_method := 'atmos_full';

  select * into v_ful from public.apply_telegram_action(v_ws1, v_o_placed, 'confirm', 'telegram:Op1', 925022);
  if not v_ful.changed or v_ful.to_status <> 'confirmed' or v_ful.stage <> 'placed' then
    raise exception 'SMOKE_M25_FAIL: placed confirm noto''g''ri: %', v_ful;
  end if;
  select * into v_ord from public.orders where id = v_o_placed;
  if v_ord.payment_method <> v_orig_method or v_ord.total_tiyin <> v_orig_total then
    raise exception 'SMOKE_M25_FAIL: placed buyurtma summa/usuli o''zgardi';
  end if;
  select count(*) into v_cnt
  from public.order_events
  where order_id = v_o_placed and type = 'stage' and to_value = 'placed';
  if v_cnt <> 0 then
    raise exception 'SMOKE_M25_FAIL: placed buyurtmada yangi stage hodisasi yozilmasligi kerak';
  end if;

  -- 8) Poyga: operator confirm -> place_cod_order (idempotent qaytish)
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_race_' || v_ws1::text, 'm25_tok_race_' || v_ws1::text, 'Nodir', '998901250007');
  v_o_race := v_lead.order_id;
  update public.orders set stage = 'abandoned' where id = v_o_race;
  perform 1 from public.apply_telegram_action(v_ws1, v_o_race, 'confirm', 'telegram:Op1', 925023);
  select * into v_cod_res from public.place_cod_order(
    v_ws1, v_o_race, 'Toshkent', 'Chilonzor', null, null, 0, 9900000, 109800000
  );
  if not v_cod_res.placed then
    raise exception 'SMOKE_M25_FAIL: poygada place_cod_order idempotent placed=true qaytarmadi';
  end if;

  -- 9) enqueue_ops_alert p_action
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_ac_' || v_ws1::text, 'm25_tok_ac_' || v_ws1::text, 'Maxfiy1', '998901250008');
  v_o_alert_confirm := v_lead.order_id;
  select public.enqueue_ops_alert(v_ws1, v_o_alert_confirm, 'price_mismatch', 'confirm') into v_added;
  if not v_added then
    raise exception 'SMOKE_M25_FAIL: enqueue_ops_alert(confirm) true bo''lishi kerak';
  end if;
  select payload into v_payload from public.outbox where dedupe_key = 'ops:price_mismatch:' || v_o_alert_confirm::text;
  if v_payload ->> 'action' <> 'confirm'
     or v_payload ->> 'shop_slug' <> v_ws_slug
     or v_payload::text like '%998901250008%'
     or v_payload::text like '%Maxfiy1%' then
    raise exception 'SMOKE_M25_FAIL: enqueue_ops_alert(confirm) payload noto''g''ri: %', v_payload;
  end if;

  -- Default 3-parametrli chaqiruv -> action = 'deliver'
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm25_ad_' || v_ws1::text, 'm25_tok_ad_' || v_ws1::text, 'Maxfiy2', '998901250009');
  v_o_alert_default := v_lead.order_id;
  select public.enqueue_ops_alert(v_ws1, v_o_alert_default, 'price_mismatch') into v_added;
  if not v_added then
    raise exception 'SMOKE_M25_FAIL: enqueue_ops_alert(default) true bo''lishi kerak';
  end if;
  select payload into v_payload from public.outbox where dedupe_key = 'ops:price_mismatch:' || v_o_alert_default::text;
  if v_payload ->> 'action' <> 'deliver' then
    raise exception 'SMOKE_M25_FAIL: default action deliver bo''lishi kerak: %', v_payload;
  end if;

  -- Noto'g'ri p_action -> INVALID_OPS_ALERT (22023)
  begin
    perform public.enqueue_ops_alert(v_ws1, v_o_alert_default, 'price_mismatch', 'bogus');
    raise exception 'SMOKE_M25_FAIL: noto''g''ri p_action 22023 ko''tarishi kerak';
  exception when sqlstate '22023' then
    null;
  end;
end $$;

rollback;
