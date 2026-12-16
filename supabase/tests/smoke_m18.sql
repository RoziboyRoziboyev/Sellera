-- M18 SQL smoke test: enqueue_daily_digests (kunlik xulosa, osilgan buyurtmalar, dedupe, ops xulosasi)
\set ON_ERROR_STOP on
begin;

do $$
declare
  -- 10:00 Toshkent, 16-dekabr => "kecha" = 15-dekabr (2026-12-14 19:00Z .. 2026-12-15 19:00Z)
  v_now timestamptz := '2026-12-16 05:00:00+00';
  v_yday timestamptz := '2026-12-15 08:00:00+00';
  v_ws1 uuid := gen_random_uuid();  -- faol + ulangan, faollik bor
  v_ws2 uuid := gen_random_uuid();  -- faol, guruh ulanmagan
  v_ws3 uuid := gen_random_uuid();  -- faol + ulangan, faollik yo'q
  v_ws4 uuid := gen_random_uuid();  -- faol + ulangan, 21 ta osilgan
  v_ws uuid;
  v_prod uuid;
  v_fun uuid;
  v_off uuid;
  v_lead record;
  v_ids uuid[] := '{}';
  v_o uuid;
  v_n int;
  v_i int;
  v_payload jsonb;
  v_ret int;
  v_num_a bigint;
  v_num_b bigint;
  v_num_c bigint;
  v_num_d bigint;
begin
  -- 0) Huquqlar va versiya
  if has_function_privilege('anon', 'public.enqueue_daily_digests(timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.enqueue_daily_digests(timestamptz)', 'EXECUTE') then
    raise exception 'SMOKE_M18_FAIL: anon/authenticated enqueue_daily_digests ni chaqira oladi';
  end if;
  if public.schema_version() < 16 then
    raise exception 'SMOKE_M18_FAIL: schema_version() >= 16 kutilgan, keldi %', public.schema_version();
  end if;

  -- enqueue_ops_alert: NULL alert endi rad etiladi (is distinct from)
  begin
    perform public.enqueue_ops_alert(gen_random_uuid(), gen_random_uuid(), null);
    raise exception 'SMOKE_M18_FAIL: NULL alert INVALID_OPS_ALERT berishi kerak';
  exception when sqlstate '22023' then
    null;
  end;

  -- Boshqa smoke'lardan qolgan faol voronkalar natijaga ta'sir qilmasin
  update public.funnels set status = 'paused' where status = 'active';
  update public.platform_settings set ops_chat_id = -10018999 where id = 1;

  insert into public.workspaces (id, name, slug, telegram_chat_id)
  values
    (v_ws1, 'M18 A', 'm18-a-' || substr(v_ws1::text, 1, 8), -10018001),
    (v_ws2, 'M18 B', 'm18-b-' || substr(v_ws2::text, 1, 8), null),
    (v_ws3, 'M18 C', 'm18-c-' || substr(v_ws3::text, 1, 8), -10018003),
    (v_ws4, 'M18 D', 'm18-d-' || substr(v_ws4::text, 1, 8), -10018004);

  foreach v_ws in array array[v_ws1, v_ws2, v_ws3, v_ws4] loop
    v_prod := gen_random_uuid();
    v_fun := gen_random_uuid();
    v_off := gen_random_uuid();
    insert into public.products (id, workspace_id, name) values (v_prod, v_ws, 'M18 Prod');
    insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
    values (v_fun, v_ws, v_prod, 'm18-fun-' || substr(v_fun::text, 1, 8), 'active', 15000000, 0);
    insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
    values (v_off, v_ws, v_fun, '1 dona', 1, 15000000, true, 0);

    v_n := case when v_ws = v_ws1 then 4 when v_ws = v_ws2 then 1 when v_ws = v_ws4 then 21 else 0 end;
    for v_i in 1..v_n loop
      select * into v_lead from public.create_lead_order(
        v_ws, v_fun, v_off,
        'm18_idem_' || v_ws::text || '_' || v_i, 'm18_tok_' || v_ws::text || '_' || v_i,
        'Maxfiy Ism', '9989012' || lpad((v_i + 10)::text, 5, '0')
      );
      v_ids := v_ids || v_lead.order_id;
    end loop;
  end loop;

  -- Hamma buyurtmalar eski (kechadan oldin) — keyin kerakli qatorlarni o'zgartiramiz
  update public.orders set created_at = v_now - interval '30 days'
  where workspace_id in (v_ws1, v_ws2, v_ws3, v_ws4);

  -- ws1: A — kecha yaratilgan, COD, tasdiqlangan 25 soat oldin (osilgan)
  --      B — tasdiqlangan 23 soat oldin (osilmagan)
  --      C — jo'natilgan 8 kun oldin (osilgan), D — 6 kun oldin (osilmagan)
  select array_agg(id order by number) into v_ids from public.orders where workspace_id = v_ws1;
  update public.orders set created_at = v_yday, placed_at = v_yday, stage = 'placed', payment_method = 'cod',
    fulfillment_status = 'confirmed', confirmed_at = v_now - interval '25 hours'
  where id = v_ids[1] returning number into v_num_a;
  update public.orders set stage = 'placed', payment_method = 'cod', placed_at = v_now - interval '30 days',
    fulfillment_status = 'confirmed', confirmed_at = v_now - interval '23 hours'
  where id = v_ids[2] returning number into v_num_b;
  update public.orders set stage = 'placed', payment_method = 'cod', placed_at = v_now - interval '30 days',
    fulfillment_status = 'shipped', shipped_at = v_now - interval '8 days'
  where id = v_ids[3] returning number into v_num_c;
  update public.orders set stage = 'placed', payment_method = 'cod', placed_at = v_now - interval '30 days',
    fulfillment_status = 'shipped', shipped_at = v_now - interval '6 days'
  where id = v_ids[4] returning number into v_num_d;

  -- ws2: kecha lid (ammo guruh ulanmagan)
  update public.orders set created_at = v_yday where workspace_id = v_ws2;

  -- ws4: 21 ta tasdiqlangan, 2 kun oldin
  update public.orders set stage = 'placed', payment_method = 'cod', placed_at = v_now - interval '30 days',
    fulfillment_status = 'confirmed', confirmed_at = v_now - interval '48 hours'
  where workspace_id = v_ws4;

  -- 1-chaqiruv: ws1 + ws4 xulosasi + 1 ops xulosasi
  select public.enqueue_daily_digests(v_now) into v_ret;
  if v_ret <> 3 then
    raise exception 'SMOKE_M18_FAIL: 1-chaqiruv 3 qator qo''shishi kerak, keldi %', v_ret;
  end if;

  select count(*) into v_n from public.outbox where payload ->> 'kind' = 'daily_digest' and workspace_id = v_ws2;
  if v_n <> 0 then raise exception 'SMOKE_M18_FAIL: ulanmagan guruhga xulosa yozilmasligi kerak'; end if;
  select count(*) into v_n from public.outbox where payload ->> 'kind' = 'daily_digest' and workspace_id = v_ws3;
  if v_n <> 0 then raise exception 'SMOKE_M18_FAIL: faolliksiz kunda xulosa yozilmasligi kerak'; end if;

  select payload into v_payload from public.outbox
  where dedupe_key = 'digest:' || v_ws1::text || ':2026-12-15';
  if v_payload is null then raise exception 'SMOKE_M18_FAIL: ws1 xulosasi topilmadi (sana noto''g''ri?)'; end if;
  if (v_payload ->> 'leads')::int <> 1 or (v_payload ->> 'cod')::int <> 1 then
    raise exception 'SMOKE_M18_FAIL: kechagi lid/COD soni noto''g''ri: %', v_payload;
  end if;
  if v_payload -> 'stale_confirmed' <> jsonb_build_array(v_num_a) then
    raise exception 'SMOKE_M18_FAIL: 25 soatlik osilgan bo''lishi, 23 soatlik bo''lmasligi kerak: %', v_payload -> 'stale_confirmed';
  end if;
  if v_payload -> 'stale_shipped' <> jsonb_build_array(v_num_c) then
    raise exception 'SMOKE_M18_FAIL: 8 kunlik jo''natilgan osilgan, 6 kunlik emas: %', v_payload -> 'stale_shipped';
  end if;
  if v_payload::text like '%998901%' or v_payload::text like '%Maxfiy%' or v_payload::text like '%customer_%' then
    raise exception 'SMOKE_M18_FAIL: payload da shaxsiy ma''lumot bor: %', v_payload;
  end if;

  select payload into v_payload from public.outbox
  where dedupe_key = 'digest:' || v_ws4::text || ':2026-12-15';
  if jsonb_array_length(v_payload -> 'stale_confirmed') <> 20 or (v_payload ->> 'stale_confirmed_more')::int <> 1 then
    raise exception 'SMOKE_M18_FAIL: 21 ta osilgan => 20 ta + more 1: %', v_payload;
  end if;

  select count(*) into v_n from public.outbox where dedupe_key = 'ops_digest:2026-12-15';
  if v_n <> 1 then raise exception 'SMOKE_M18_FAIL: ops xulosasi 1 ta bo''lishi kerak, keldi %', v_n; end if;
  select payload into v_payload from public.outbox where dedupe_key = 'ops_digest:2026-12-15';
  if jsonb_array_length(v_payload -> 'rows') <> 4 then
    raise exception 'SMOKE_M18_FAIL: ops xulosasida 4 qator kutilgan: %', v_payload;
  end if;

  -- 2-chaqiruv: dedupe
  select public.enqueue_daily_digests(v_now) into v_ret;
  if v_ret <> 0 then
    raise exception 'SMOKE_M18_FAIL: 2-chaqiruv 0 qaytarishi kerak, keldi %', v_ret;
  end if;

  -- Ops guruhi ulanmagan bo'lsa ops xulosasi yo'q
  update public.platform_settings set ops_chat_id = null where id = 1;
  select public.enqueue_daily_digests(v_now + interval '1 day') into v_ret;
  select count(*) into v_n from public.outbox where dedupe_key = 'ops_digest:2026-12-16';
  if v_n <> 0 then raise exception 'SMOKE_M18_FAIL: ops guruhi ulanmagan — ops xulosasi bo''lmasligi kerak'; end if;
end $$;

rollback;
