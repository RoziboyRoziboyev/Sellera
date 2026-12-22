-- M27 SQL smoke test: update_order_address (orders+customers, optimistic lock timestamptz, PII-free events/outbox, guards)
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ver int;
  v_ws1 uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_lead record;
  v_o_new uuid;
  v_o_conf uuid;
  v_o_lead uuid;
  v_o_shipped uuid;
  v_o_cancelled uuid;
  v_o_erased uuid;
  v_ord public.orders%rowtype;
  v_cust public.customers%rowtype;
  v_res record;
  v_evt record;
  v_expected_ts timestamptz;
  v_cnt_ev_before int;
  v_cnt_ob_before int;
  v_cnt int;
  v_tg_payload jsonb;
  v_crm_payload jsonb;
begin
  -- 1) Schema versiya va huquqlar
  select public.schema_version() into v_ver;
  if v_ver < 21 then
    raise exception 'SMOKE_M27_FAIL: schema_version() >= 21 kutilgan, keldi %', v_ver;
  end if;

  if has_function_privilege('anon', 'public.update_order_address(uuid,uuid,text,text,text,text,timestamptz,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.update_order_address(uuid,uuid,text,text,text,text,timestamptz,text)', 'EXECUTE') then
    raise exception 'SMOKE_M27_FAIL: anon/authenticated update_order_address EXECUTE huquqiga ega';
  end if;
  if not has_function_privilege('service_role', 'public.update_order_address(uuid,uuid,text,text,text,text,timestamptz,text)', 'EXECUTE') then
    raise exception 'SMOKE_M27_FAIL: service_role update_order_address EXECUTE huquqiga ega emas';
  end if;

  -- Seed
  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values
    (v_ws1, 'M27 Shop 1', 'm27-s1-' || substr(v_ws1::text, 1, 8), -10027001),
    (v_ws2, 'M27 Shop 2', 'm27-s2-' || substr(v_ws2::text, 1, 8), -10027002);
  insert into public.products (id, workspace_id, name) values (v_prod1, v_ws1, 'M27 Prod');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun1, v_ws1, v_prod1, 'm27-f1-' || substr(v_fun1::text, 1, 8), 'active', 20000000, 3000000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off1, v_ws1, v_fun1, '1 dona', 1, 20000000, true, 0);

  -- placed + new
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm27_new_' || v_ws1::text, 'm27_tok_new_' || v_ws1::text, 'Ali', '998901270001');
  v_o_new := v_lead.order_id;
  update public.orders o
  set stage = 'placed', payment_method = 'cod', placed_at = now(),
      delivery_fee_tiyin = o.lead_delivery_fee_tiyin,
      total_tiyin = o.subtotal_tiyin + o.lead_delivery_fee_tiyin,
      discount_tiyin = 0, prepay_tiyin = 0
  where o.id = v_o_new;

  -- 2) placed + new muvaffaqiyatli yangilash (trim bilan)
  select o.updated_at into v_expected_ts from public.orders o where o.id = v_o_new;
  select * into v_res from public.update_order_address(
    v_ws1,
    v_o_new,
    '  Toshkent shahri  ',
    '  Chilonzor tumani  ',
    '  MaxfiyKocha 12-uy  ',
    '  MaxfiyIzoh soat 18:00  ',
    v_expected_ts,
    'admin:owner@sellera.uz'
  );
  if not v_res.changed
     or v_res.changed_fields <> array['region', 'district', 'address', 'comment']::text[]
     or v_res.updated_at is null then
    raise exception 'SMOKE_M27_FAIL: placed+new yangilash natijasi xato: %', v_res;
  end if;

  select * into v_ord from public.orders o where o.id = v_o_new;
  if v_ord.region <> 'Toshkent shahri'
     or v_ord.district <> 'Chilonzor tumani'
     or v_ord.address <> 'MaxfiyKocha 12-uy'
     or v_ord.customer_comment <> 'MaxfiyIzoh soat 18:00' then
    raise exception 'SMOKE_M27_FAIL: orders ustunlari noto''g''ri yangilandi';
  end if;

  select * into v_cust from public.customers c where c.id = v_ord.customer_id and c.workspace_id = v_ws1;
  if v_cust.region <> 'Toshkent shahri'
     or v_cust.district <> 'Chilonzor tumani'
     or v_cust.address <> 'MaxfiyKocha 12-uy' then
    raise exception 'SMOKE_M27_FAIL: customers ustunlari noto''g''ri yangilandi';
  end if;

  -- order_events va outbox: PII/manzil matni yo'q
  select * into v_evt
  from public.order_events oe
  where oe.order_id = v_o_new and oe.type = 'address';
  if not found
     or v_evt.from_value is not null
     or v_evt.to_value is not null
     or v_evt.actor <> 'admin:owner@sellera.uz'
     or v_evt.data <> jsonb_build_object('fields', jsonb_build_array('region', 'district', 'address', 'comment'))
     or v_evt.data::text like '%MaxfiyKocha%'
     or v_evt.data::text like '%MaxfiyIzoh%'
     or v_evt.data::text like '%Chilonzor%'
     or v_evt.data::text like '%Toshkent%' then
    raise exception 'SMOKE_M27_FAIL: order_events noto''g''ri: %', v_evt;
  end if;

  select ob.payload into v_tg_payload
  from public.outbox ob
  where ob.dedupe_key = 'tg:edit:address:' || v_o_new::text || ':' || v_evt.id::text
    and ob.topic = 'telegram.edit';
  if not found
     or v_tg_payload::text like '%MaxfiyKocha%'
     or v_tg_payload::text like '%MaxfiyIzoh%'
     or v_tg_payload::text like '%Chilonzor%'
     or v_tg_payload::text like '%Toshkent%' then
    raise exception 'SMOKE_M27_FAIL: telegram.edit outbox noto''g''ri: %', v_tg_payload;
  end if;

  select ob.payload into v_crm_payload
  from public.outbox ob
  where ob.dedupe_key = 'crm:upd:address:' || v_o_new::text || ':' || v_evt.id::text
    and ob.topic = 'crm.update';
  if not found
     or v_crm_payload::text like '%MaxfiyKocha%'
     or v_crm_payload::text like '%MaxfiyIzoh%'
     or v_crm_payload::text like '%Chilonzor%'
     or v_crm_payload::text like '%Toshkent%' then
    raise exception 'SMOKE_M27_FAIL: crm.update outbox noto''g''ri: %', v_crm_payload;
  end if;

  -- 3) O'zgarishsiz qayta chaqiruv -> changed = false, yangi event/outbox yo'q
  select count(*) into v_cnt_ev_before from public.order_events where order_id = v_o_new;
  select count(*) into v_cnt_ob_before from public.outbox where order_id = v_o_new;

  select * into v_res from public.update_order_address(
    v_ws1,
    v_o_new,
    'Toshkent shahri',
    'Chilonzor tumani',
    'MaxfiyKocha 12-uy',
    'MaxfiyIzoh soat 18:00',
    v_res.updated_at,
    'admin:owner@sellera.uz'
  );
  if v_res.changed or coalesce(cardinality(v_res.changed_fields), 0) <> 0 then
    raise exception 'SMOKE_M27_FAIL: o''zgarishsiz chaqiruv changed=false bo''lishi kerak: %', v_res;
  end if;
  select count(*) into v_cnt from public.order_events where order_id = v_o_new;
  if v_cnt <> v_cnt_ev_before then
    raise exception 'SMOKE_M27_FAIL: o''zgarishsiz chaqiruv order_events yozdi';
  end if;
  select count(*) into v_cnt from public.outbox where order_id = v_o_new;
  if v_cnt <> v_cnt_ob_before then
    raise exception 'SMOKE_M27_FAIL: o''zgarishsiz chaqiruv outbox yozdi';
  end if;

  -- 4) Qisman o'zgarish (faqat izoh)
  select * into v_res from public.update_order_address(
    v_ws1,
    v_o_new,
    'Toshkent shahri',
    'Chilonzor tumani',
    'MaxfiyKocha 12-uy',
    'YangiIzoh',
    v_res.updated_at,
    'admin:owner@sellera.uz'
  );
  if not v_res.changed or v_res.changed_fields <> array['comment']::text[] then
    raise exception 'SMOKE_M27_FAIL: qisman izoh o''zgarishi xato: %', v_res;
  end if;

  -- 5) STALE_ORDER (22023, 40001 emas) — bitta tranzaksiyada now() o'zgarmagani uchun ataylab eski timestamptz
  begin
    perform 1 from public.update_order_address(
      v_ws1,
      v_o_new,
      'Toshkent shahri',
      'Chilonzor tumani',
      null,
      null,
      v_res.updated_at - interval '1 second',
      'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: eskirgan updated_at STALE_ORDER ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%STALE_ORDER%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (STALE_ORDER): %', sqlerrm;
    end if;
  end;

  -- 6) placed + confirmed (whitespace -> null)
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm27_conf_' || v_ws1::text, 'm27_tok_conf_' || v_ws1::text, 'Vali', '998901270002');
  v_o_conf := v_lead.order_id;
  perform 1 from public.apply_telegram_action(v_ws1, v_o_conf, 'confirm', 'telegram:Op1', 927001);
  select o.updated_at into v_expected_ts from public.orders o where o.id = v_o_conf;
  select * into v_res from public.update_order_address(
    v_ws1,
    v_o_conf,
    'Samarqand viloyati',
    'Urgut tumani',
    '   ',
    '',
    v_expected_ts,
    'admin:owner@sellera.uz'
  );
  if not v_res.changed or v_res.changed_fields <> array['region', 'district']::text[] then
    raise exception 'SMOKE_M27_FAIL: confirmed yangilash xato: %', v_res;
  end if;
  select * into v_ord from public.orders o where o.id = v_o_conf;
  if v_ord.address is not null or v_ord.customer_comment is not null then
    raise exception 'SMOKE_M27_FAIL: bo''sh address/comment null bo''lishi kerak';
  end if;

  -- 7) Boshqa workspace -> ORDER_NOT_FOUND (P0002)
  begin
    perform 1 from public.update_order_address(
      v_ws2,
      v_o_new,
      'Toshkent shahri',
      'Chilonzor tumani',
      null,
      null,
      v_res.updated_at,
      'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: boshqa workspace ORDER_NOT_FOUND ko''tarishi kerak';
  exception when sqlstate 'P0002' then
    if sqlerrm not like '%ORDER_NOT_FOUND%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan P0002 xato: %', sqlerrm;
    end if;
  end;

  -- 8) O'chirilgan mijoz -> CUSTOMER_ERASED (22023)
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm27_er_' || v_ws1::text, 'm27_tok_er_' || v_ws1::text, 'Soli', '998901270003');
  v_o_erased := v_lead.order_id;
  update public.orders o
  set stage = 'placed', payment_method = 'cod', placed_at = now(),
      customer_phone = '000000000000',
      customer_name = 'O''chirilgan mijoz'
  where o.id = v_o_erased;
  select o.updated_at into v_expected_ts from public.orders o where o.id = v_o_erased;
  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_erased, 'Toshkent shahri', 'Chilonzor tumani', null, null, v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: o''chirilgan mijoz CUSTOMER_ERASED ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%CUSTOMER_ERASED%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (CUSTOMER_ERASED): %', sqlerrm;
    end if;
  end;

  -- 9) INVALID_TRANSITION: lead_captured, shipped, cancelled
  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm27_ld_' || v_ws1::text, 'm27_tok_ld_' || v_ws1::text, 'Gani', '998901270004');
  v_o_lead := v_lead.order_id;
  select o.updated_at into v_expected_ts from public.orders o where o.id = v_o_lead;
  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_lead, 'Toshkent shahri', 'Chilonzor tumani', null, null, v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: lead_captured INVALID_TRANSITION ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%INVALID_TRANSITION%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (lead_captured): %', sqlerrm;
    end if;
  end;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm27_sh_' || v_ws1::text, 'm27_tok_sh_' || v_ws1::text, 'Karim', '998901270005');
  v_o_shipped := v_lead.order_id;
  perform 1 from public.apply_telegram_action(v_ws1, v_o_shipped, 'confirm', 'telegram:Op1', 927002);
  perform 1 from public.apply_fulfillment_action(v_ws1, v_o_shipped, 'ship', 'telegram:Op1', 2001, 927003);
  select o.updated_at into v_expected_ts from public.orders o where o.id = v_o_shipped;
  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_shipped, 'Toshkent shahri', 'Chilonzor tumani', null, null, v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: shipped INVALID_TRANSITION ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%INVALID_TRANSITION%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (shipped): %', sqlerrm;
    end if;
  end;

  select * into v_lead from public.create_lead_order(v_ws1, v_fun1, v_off1, 'm27_cx_' || v_ws1::text, 'm27_tok_cx_' || v_ws1::text, 'Laziz', '998901270006');
  v_o_cancelled := v_lead.order_id;
  update public.orders o
  set stage = 'placed', payment_method = 'cod', placed_at = now(), fulfillment_status = 'cancelled', cancel_reason = 'no_answer'
  where o.id = v_o_cancelled;
  select o.updated_at into v_expected_ts from public.orders o where o.id = v_o_cancelled;
  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_cancelled, 'Toshkent shahri', 'Chilonzor tumani', null, null, v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: cancelled INVALID_TRANSITION ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%INVALID_TRANSITION%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (cancelled): %', sqlerrm;
    end if;
  end;

  -- 10) INVALID_ADDRESS: bo'sh tuman, bo'sh viloyat, 121 belgili viloyat, 501 belgili address/comment
  select o.updated_at into v_expected_ts from public.orders o where o.id = v_o_new;
  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_new, 'Toshkent shahri', '   ', null, null, v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: bo''sh tuman INVALID_ADDRESS ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%INVALID_ADDRESS%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (bo''sh tuman): %', sqlerrm;
    end if;
  end;

  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_new, repeat('a', 121), 'Chilonzor tumani', null, null, v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: 121 belgili viloyat INVALID_ADDRESS ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%INVALID_ADDRESS%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (viloyat uzun): %', sqlerrm;
    end if;
  end;

  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_new, 'Toshkent shahri', 'Chilonzor tumani', repeat('b', 501), null, v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: 501 belgili address INVALID_ADDRESS ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%INVALID_ADDRESS%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (address uzun): %', sqlerrm;
    end if;
  end;

  begin
    perform 1 from public.update_order_address(
      v_ws1, v_o_new, 'Toshkent shahri', 'Chilonzor tumani', null, repeat('c', 501), v_expected_ts, 'admin:owner@sellera.uz'
    );
    raise exception 'SMOKE_M27_FAIL: 501 belgili comment INVALID_ADDRESS ko''tarishi kerak';
  exception when sqlstate '22023' then
    if sqlerrm not like '%INVALID_ADDRESS%' then
      raise exception 'SMOKE_M27_FAIL: kutilmagan 22023 xato (comment uzun): %', sqlerrm;
    end if;
  end;
end $$;

rollback;
