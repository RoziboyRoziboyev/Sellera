-- M13 SQL smoke test: narx qotirish, PRICE_MISMATCH invariantlari va ruxsatlar
\set ON_ERROR_STOP on

do $$
declare
  v_ws_id uuid := gen_random_uuid();
  v_prod_id uuid := gen_random_uuid();
  v_funnel_id uuid := gen_random_uuid();
  v_offer_id uuid := gen_random_uuid();
  v_lead1 record;
  v_lead2 record;
  v_lead3 record;
  v_lead_deliv bigint;
  v_cod record;
  v_pay record;
  v_err text;
begin
  insert into public.workspaces (id, name, slug)
  values (v_ws_id, 'M13 Smoke Shop', 'm13-smoke-' || substr(v_ws_id::text, 1, 8));

  insert into public.products (id, workspace_id, name)
  values (v_prod_id, v_ws_id, 'M13 Mahsulot');

  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_funnel_id, v_ws_id, v_prod_id, 'm13-funnel-' || substr(v_ws_id::text, 1, 8), 'active', 10000000, 2000000);

  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_offer_id, v_ws_id, v_funnel_id, '1 dona', 1, 10000000, true, 0);

  -- 1) Lid yaratish -> lead_delivery_fee_tiyin = voronka yetkazish narxi (2 000 000)
  select * into v_lead1 from public.create_lead_order(
    v_ws_id, v_funnel_id, v_offer_id,
    'idemp_m13_1_' || substr(v_ws_id::text, 1, 8),
    'm13_tok_1_' || substr(v_ws_id::text, 1, 8),
    'Ali', '998901234501'
  );

  select lead_delivery_fee_tiyin into v_lead_deliv
  from public.orders where id = v_lead1.order_id;
  if v_lead_deliv <> 2000000 then
    raise exception 'SMOKE_M13_FAIL: lead_delivery_fee_tiyin kutilgan 2000000, keldi %', v_lead_deliv;
  end if;

  -- 2) Paket narxi va voronka yetkazish narxi o'zgartiriladi
  update public.funnel_offers set price_tiyin = 15000000 where id = v_offer_id;
  update public.funnels set delivery_fee_tiyin = 3500000 where id = v_funnel_id;

  -- Yangi summa bilan place_cod_order -> PRICE_MISMATCH
  begin
    perform * from public.place_cod_order(
      v_ws_id, v_lead1.order_id, 'Toshkent', 'Chilonzor', null, null,
      0, 3500000, 13500000
    );
    raise exception 'SMOKE_M13_FAIL: yangi yetkazish narxi bilan COD o''tmasligi kerak';
  exception when sqlstate 'P0001' then
    get stacked diagnostics v_err = message_text;
    if v_err <> 'PRICE_MISMATCH' then
      raise exception 'SMOKE_M13_FAIL: kutilgan PRICE_MISMATCH, keldi %', v_err;
    end if;
  end;

  -- delivery=0 bilan place_cod_order -> PRICE_MISMATCH
  begin
    perform * from public.place_cod_order(
      v_ws_id, v_lead1.order_id, 'Toshkent', 'Chilonzor', null, null,
      0, 0, 10000000
    );
    raise exception 'SMOKE_M13_FAIL: COD delivery=0 bilan o''tmasligi kerak';
  exception when sqlstate 'P0001' then
    get stacked diagnostics v_err = message_text;
    if v_err <> 'PRICE_MISMATCH' then
      raise exception 'SMOKE_M13_FAIL: kutilgan PRICE_MISMATCH, keldi %', v_err;
    end if;
  end;

  -- Eski summa bilan place_cod_order -> o'tadi
  select * into v_cod from public.place_cod_order(
    v_ws_id, v_lead1.order_id, 'Toshkent', 'Chilonzor', null, null,
    0, 2000000, 12000000
  );
  if not v_cod.placed or v_cod.stage <> 'placed' then
    raise exception 'SMOKE_M13_FAIL: eski summa bilan COD o''tmadi';
  end if;

  -- Placed COD buyurtmaga takroriy chaqiruv (noto'g'ri/yangi summa bilan ham) -> idempotent qaytadi
  select * into v_cod from public.place_cod_order(
    v_ws_id, v_lead1.order_id, 'Toshkent', 'Chilonzor', null, null,
    0, 3500000, 18500000
  );
  if not v_cod.placed or v_cod.stage <> 'placed' then
    raise exception 'SMOKE_M13_FAIL: placed COD idempotent qaytishi kerak';
  end if;

  -- 3) start_payment('full') delivery=0 bilan o'tadi, keyin abandoned -> COD eski lead_delivery_fee_tiyin bilan
  select * into v_lead2 from public.create_lead_order(
    v_ws_id, v_funnel_id, v_offer_id,
    'idemp_m13_2_' || substr(v_ws_id::text, 1, 8),
    'm13_tok_2_' || substr(v_ws_id::text, 1, 8),
    'Vali', '998901234502'
  );

  select * into v_pay from public.start_payment(
    v_ws_id, v_lead2.order_id, 'full', 14000000, 1000000, 0, 14000000, 0,
    null, null, null, null
  );
  if v_pay.payment_id is null then
    raise exception 'SMOKE_M13_FAIL: start_payment full delivery=0 o''tmadi';
  end if;

  -- Abandoned holatiga o'tkazamiz va voronka yetkazishini yana o'zgartiramiz; COD v_lead2 ning 3 500 000 dan o'tadi
  update public.funnels set delivery_fee_tiyin = 5000000 where id = v_funnel_id;
  update public.orders set stage = 'abandoned', abandoned_at = now() where id = v_lead2.order_id;
  select * into v_cod from public.place_cod_order(
    v_ws_id, v_lead2.order_id, 'Samarqand', 'Markaz', null, null,
    0, 3500000, 18500000
  );
  if not v_cod.was_abandoned then
    raise exception 'SMOKE_M13_FAIL: abandoned -> COD was_abandoned=true bo''lishi kerak';
  end if;

  -- 4) Noto'g'ri total, manfiy chegirma, chegirma > subtotal, prepay > total -> PRICE_MISMATCH
  select * into v_lead3 from public.create_lead_order(
    v_ws_id, v_funnel_id, v_offer_id,
    'idemp_m13_3_' || substr(v_ws_id::text, 1, 8),
    'm13_tok_3_' || substr(v_ws_id::text, 1, 8),
    'Gani', '998901234503'
  );

  -- Noto'g'ri total
  begin
    perform * from public.place_cod_order(v_ws_id, v_lead3.order_id, 'T', 'C', null, null, 0, 3500000, 9999999);
    raise exception 'SMOKE_M13_FAIL: noto''g''ri total o''tmasligi kerak';
  exception when sqlstate 'P0001' then null;
  end;

  -- Manfiy chegirma
  begin
    perform * from public.start_payment(v_ws_id, v_lead3.order_id, 'full', 18500001, -1, 3500000, 18500001, 0);
    raise exception 'SMOKE_M13_FAIL: manfiy chegirma o''tmasligi kerak';
  exception when sqlstate 'P0001' then null;
  end;

  -- Chegirma > subtotal
  begin
    perform * from public.start_payment(v_ws_id, v_lead3.order_id, 'full', 2500000, 16000000, 3500000, 2500000, 0);
    raise exception 'SMOKE_M13_FAIL: chegirma > subtotal o''tmasligi kerak';
  exception when sqlstate 'P0001' then null;
  end;

  -- Prepay > total
  begin
    perform * from public.start_payment(v_ws_id, v_lead3.order_id, 'prepay', 20000000, 0, 3500000, 18500000, 20000000);
    raise exception 'SMOKE_M13_FAIL: prepay > total o''tmasligi kerak';
  exception when sqlstate 'P0001' then null;
  end;

  -- 5) anon va authenticated funksiyalarni chaqira olmaydi
  if has_function_privilege('anon', 'public.place_cod_order(uuid,uuid,text,text,text,text,bigint,bigint,bigint)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.place_cod_order(uuid,uuid,text,text,text,text,bigint,bigint,bigint)', 'EXECUTE') then
    raise exception 'SMOKE_M13_FAIL: anon/authenticated place_cod_order ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.start_payment(uuid,uuid,text,bigint,bigint,bigint,bigint,bigint,text,text,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.start_payment(uuid,uuid,text,bigint,bigint,bigint,bigint,bigint,text,text,text,text)', 'EXECUTE') then
    raise exception 'SMOKE_M13_FAIL: anon/authenticated start_payment ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.set_order_lead_delivery_fee()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.set_order_lead_delivery_fee()', 'EXECUTE') then
    raise exception 'SMOKE_M13_FAIL: anon/authenticated trigger funksiyasini chaqira oladi';
  end if;
end $$;
