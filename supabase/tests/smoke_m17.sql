-- M17 SQL smoke test: schema_migrations, schema_version(), enqueue_ops_alert
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_cnt int;
  v_ver int;
  v_ws1 uuid := gen_random_uuid();
  v_ws2 uuid := gen_random_uuid();
  v_prod1 uuid := gen_random_uuid();
  v_fun1 uuid := gen_random_uuid();
  v_off1 uuid := gen_random_uuid();
  v_lead record;
  v_ord_id uuid;
  v_added boolean;
  v_payload jsonb;
begin
  -- 1) schema_migrations 1..15 va schema_version() = 15
  select count(*) into v_cnt from public.schema_migrations where version between 1 and 15;
  if v_cnt <> 15 then
    raise exception 'SMOKE_M17_FAIL: schema_migrations da 1..15 (15 ta) bo''lishi kerak, keldi %', v_cnt;
  end if;

  select public.schema_version() into v_ver;
  if v_ver < 15 then
    raise exception 'SMOKE_M17_FAIL: schema_version() >= 15 kutilgan, keldi %', v_ver;
  end if;

  -- 2) anon/authenticated huquqlari = false
  if has_table_privilege('anon', 'public.schema_migrations', 'SELECT')
     or has_table_privilege('authenticated', 'public.schema_migrations', 'SELECT') then
    raise exception 'SMOKE_M17_FAIL: anon/authenticated schema_migrations ni o''qiy oladi';
  end if;

  if has_function_privilege('anon', 'public.schema_version()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.schema_version()', 'EXECUTE') then
    raise exception 'SMOKE_M17_FAIL: anon/authenticated schema_version() ni chaqira oladi';
  end if;

  if has_function_privilege('anon', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_ops_alert(uuid,uuid,text,text)', 'EXECUTE') then
    raise exception 'SMOKE_M17_FAIL: anon/authenticated enqueue_ops_alert ni chaqira oladi';
  end if;

  -- 3) enqueue_ops_alert sinovi
  insert into public.workspaces (id, name, slug)
  values
    (v_ws1, 'M17 Shop', 'm17-shop-' || substr(v_ws1::text, 1, 8)),
    (v_ws2, 'M17 Other', 'm17-other-' || substr(v_ws2::text, 1, 8));
  insert into public.products (id, workspace_id, name) values (v_prod1, v_ws1, 'M17 Prod');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun1, v_ws1, v_prod1, 'm17-fun-' || substr(v_fun1::text, 1, 8), 'active', 15000000, 0);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off1, v_ws1, v_fun1, '1 dona', 1, 15000000, true, 0);

  select * into v_lead from public.create_lead_order(
    v_ws1, v_fun1, v_off1, 'm17_idemp_' || v_ws1::text, 'm17_tok_' || v_ws1::text, 'Maxfiy Ism', '998901234588'
  );
  v_ord_id := v_lead.order_id;

  -- Noto'g'ri alert -> INVALID_OPS_ALERT
  begin
    perform public.enqueue_ops_alert(v_ws1, v_ord_id, 'unknown_alert');
    raise exception 'SMOKE_M17_FAIL: noto''g''ri alert INVALID_OPS_ALERT ko''tarishi kerak';
  exception when sqlstate '22023' then
    null;
  end;

  -- Boshqa workspace -> ORDER_NOT_FOUND
  begin
    perform public.enqueue_ops_alert(v_ws2, v_ord_id, 'price_mismatch');
    raise exception 'SMOKE_M17_FAIL: boshqa workspace ORDER_NOT_FOUND ko''tarishi kerak';
  exception when sqlstate 'P0002' then
    null;
  end;

  -- 1-chaqiruv -> true, payload'da shop_slug bor, customer_* yo'q
  select public.enqueue_ops_alert(v_ws1, v_ord_id, 'price_mismatch') into v_added;
  if not v_added then
    raise exception 'SMOKE_M17_FAIL: birinchi chaqiruv true bo''lishi kerak';
  end if;

  select payload into v_payload
  from public.outbox
  where dedupe_key = 'ops:price_mismatch:' || v_ord_id::text;

  if v_payload ->> 'shop_slug' <> 'm17-shop-' || substr(v_ws1::text, 1, 8) then
    raise exception 'SMOKE_M17_FAIL: shop_slug noto''g''ri: %', v_payload;
  end if;
  if v_payload::text like '%998901234588%' or v_payload::text like '%Maxfiy Ism%' or v_payload ? 'customer_name' or v_payload ? 'customer_phone' then
    raise exception 'SMOKE_M17_FAIL: ops_alert payload da shaxsiy ma''lumot bor: %', v_payload;
  end if;

  -- 2-chaqiruv -> false (dedupe)
  select public.enqueue_ops_alert(v_ws1, v_ord_id, 'price_mismatch') into v_added;
  if v_added then
    raise exception 'SMOKE_M17_FAIL: ikkinchi chaqiruv false (dedupe) bo''lishi kerak';
  end if;
end $$;

rollback;
