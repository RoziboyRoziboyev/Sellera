-- M36 qo'shimcha smoke: kech kelgan javob, sinov kaliti va muddati, uzish, forma lidlari,
-- tarif sharti, sotuvchi qayta aloqasi, suhbat matni.
\set ON_ERROR_STOP on
begin;

create function pg_temp.mk_order(p_ws uuid, p_phone text, p_stage text, p_source text, p_at timestamptz)
returns uuid language plpgsql as $$
declare v_c uuid; v_o uuid; v_f record;
begin
  select id, product_id into v_f from public.funnels where workspace_id = p_ws limit 1;
  insert into public.customers (workspace_id, phone, name) values (p_ws, p_phone, 'Xaridor') returning id into v_c;
  insert into public.orders (
    workspace_id, funnel_id, product_id, customer_id, public_token, idempotency_key,
    customer_name, customer_phone, quantity, subtotal_tiyin, delivery_fee_tiyin, lead_delivery_fee_tiyin, total_tiyin,
    stage, source, payment_status, fulfillment_status, created_at, abandoned_at
  ) values (
    p_ws, v_f.id, v_f.product_id, v_c, gen_random_uuid()::text, gen_random_uuid()::text,
    'Xaridor', p_phone, 1, 15000000, 3000000, 3000000, 18000000,
    p_stage, p_source, 'unpaid', 'new', p_at - interval '10 minutes',
    case when p_stage = 'abandoned' then p_at - interval '2 minutes' end
  ) returning id into v_o;
  return v_o;
end $$;

do $$
declare
  t0 timestamptz := '2026-12-24 05:00:00+00'; -- 10:00 Toshkent
  v_ws uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_o uuid; v_o2 uuid; v_c1 uuid; v_c2 uuid; v_n int; v_b record; v_dec text; v_i int := 0; v_err text;
begin
  if has_function_privilege('anon', 'public.workspace_can_use_agent(uuid,timestamptz)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.save_agent_transcript(uuid,uuid,jsonb)', 'EXECUTE') then
    raise exception 'M36B: yangi funksiyalar ochiq';
  end if;

  insert into public.workspaces (id, name, slug) values (v_ws, 'M36B', 'm36b-' || substr(v_ws::text, 1, 8));
  insert into public.products (id, workspace_id, name) values (v_prod, v_ws, 'Mahsulot');
  insert into public.funnels (workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_ws, v_prod, 'm36b-' || substr(v_ws::text, 1, 8), 'active', 15000000, 3000000);
  insert into public.integrations (workspace_id, provider, status, config) values (
    v_ws, 'gapi', 'connected', jsonb_build_object(
      'line_id', 'l', 'agent_id', 'a', 'key_version', 'k1', 'daily_call_limit', 200,
      'auto_abandoned', true, 'auto_cod', true, 'auto_form', true, 'auto_enabled_at', '2026-12-23T00:00:00Z'));

  -- 1) Kech kelgan javob ikkinchi urinishni to'xtatadi (uch xil javob)
  foreach v_dec in array array['refused', 'confirmed', 'callback'] loop
    v_i := v_i + 1;
    v_o := pg_temp.mk_order(v_ws, '99890222000' || v_i, 'abandoned', 'site', t0);
    perform public.enqueue_due_agent_calls(5, t0);
    select id into strict v_c1 from public.agent_calls where order_id = v_o;
    perform public.begin_agent_call(v_c1, t0);
    perform public.record_agent_call_state(v_ws, v_c1, 'ended', 'g' || v_i, 'r' || v_i, 'agent_hung_up', 'agent_failed', null, 20, 1, false, 1, t0 + interval '1 minute');
    select id into strict v_c2 from public.agent_calls where order_id = v_o and attempt = 2 and state = 'queued';
    perform public.save_agent_result(v_ws, 'r' || v_i, null, v_dec, null, null, null, t0 + interval '90 seconds');
    if (select state from public.agent_calls where id = v_c2) <> 'skipped' then
      raise exception 'M36B: % dan keyin 2-urinish to''xtamadi', v_dec;
    end if;
    select * into v_b from public.begin_agent_call(v_c2, t0 + interval '20 minutes');
    if v_b.action <> 'skip' then raise exception 'M36B: 2-urinish % qaytardi', v_b.action; end if;
  end loop;

  -- 1b) Ikkinchi himoya: qator qo'lda queued bo'lsa ham begin to'xtatadi
  update public.agent_calls set state = 'queued', ended_at = null where id = v_c2;
  select * into v_b from public.begin_agent_call(v_c2, t0 + interval '20 minutes');
  if v_b.action <> 'skip' then raise exception 'M36B: ikkinchi himoya ishlamadi'; end if;

  -- 1a) Javob kelmasa 2-urinish ketadi; suhbat matni navbatga tushadi
  v_o := pg_temp.mk_order(v_ws, '998902220010', 'abandoned', 'site', t0);
  perform public.enqueue_due_agent_calls(5, t0);
  select id into strict v_c1 from public.agent_calls where order_id = v_o;
  perform public.begin_agent_call(v_c1, t0);
  perform public.record_agent_call_state(v_ws, v_c1, 'ended', 'g10', 'r10', 'x', 'agent_failed', null, 20, 1, false, 1, t0 + interval '1 minute');
  select id into strict v_c2 from public.agent_calls where order_id = v_o and attempt = 2;
  select * into v_b from public.begin_agent_call(v_c2, t0 + interval '20 minutes');
  if v_b.action <> 'dial' then raise exception 'M36B: 2-urinish ketmadi: %', v_b.action; end if;
  if (select count(*) from public.outbox where topic = 'agent.transcript' and order_id = v_o) <> 1 then
    raise exception 'M36B: agent.transcript navbatda yo''q';
  end if;

  -- 10) Suhbat matni saqlanadi, mijoz o'chirilsa o'chadi va qayta yozilmaydi
  if not public.save_agent_transcript(v_ws, v_c1, '[{"role":"user","text":"Alo"}]') then
    raise exception 'M36B: transcript saqlanmadi';
  end if;
  update public.orders set customer_phone = '000000000000' where id = v_o;
  if (select transcript from public.agent_calls where id = v_c1) is not null
     or public.save_agent_transcript(v_ws, v_c1, '[{"role":"user","text":"Alo"}]') then
    raise exception 'M36B: o''chirilgan mijoz suhbati qoldi';
  end if;

  -- 14) Agent tasdiqlaydi: qo'ng'iroq tugagach, bo'sh manzil to'ldiriladi
  v_o := pg_temp.mk_order(v_ws, '998902220040', 'abandoned', 'site', t0);
  update public.orders set region = 'Toshkent shahri', district = 'Chilonzor tumani' where id = v_o;
  perform public.enqueue_due_agent_calls(5, t0);
  select id into strict v_c1 from public.agent_calls where order_id = v_o;
  perform public.begin_agent_call(v_c1, t0);
  perform public.record_agent_call_state(v_ws, v_c1, 'dialing', 'g40', 'r40', null, null, null, null, null, false, 1, t0);
  perform public.save_agent_result(v_ws, 'r40', null, 'confirmed', '5-kvartal, 12-uy', null, null, t0);
  if (select fulfillment_status from public.orders where id = v_o) <> 'new' then
    raise exception 'M36B: suhbat tugamasdan tasdiqlandi';
  end if;
  perform public.record_agent_call_state(v_ws, v_c1, 'ended', 'g40', 'r40', 'x', 'agreed', null, 30, 1, false, 1, t0 + interval '1 minute');
  if not exists (select 1 from public.orders where id = v_o and stage = 'placed' and payment_method = 'cod'
                 and fulfillment_status = 'confirmed' and total_tiyin = 18000000 and address = '5-kvartal, 12-uy')
     or (select count(*) from public.order_events where order_id = v_o and type = 'fulfillment' and actor = 'agent:GAPI') <> 1
     or (select count(*) from public.outbox where dedupe_key = 'tg:reply:agent:' || v_c1::text) <> 1 then
    raise exception 'M36B: agent buyurtmani tasdiqlamadi';
  end if;

  -- 14b) Suhbat ichida fikridan qaytdi: tasdiqlanmaydi
  v_o := pg_temp.mk_order(v_ws, '998902220041', 'abandoned', 'site', t0);
  perform public.enqueue_due_agent_calls(5, t0);
  select id into strict v_c1 from public.agent_calls where order_id = v_o;
  perform public.begin_agent_call(v_c1, t0);
  perform public.record_agent_call_state(v_ws, v_c1, 'dialing', 'g41', 'r41', null, null, null, null, null, false, 1, t0);
  perform public.save_agent_result(v_ws, 'r41', null, 'confirmed', null, null, null, t0);
  perform public.save_agent_result(v_ws, 'r41', null, 'refused', null, null, null, t0);
  perform public.record_agent_call_state(v_ws, v_c1, 'ended', 'g41', 'r41', 'x', 'declined', null, 30, 1, false, 1, t0);
  if (select fulfillment_status from public.orders where id = v_o) <> 'new' then
    raise exception 'M36B: rad etgan mijoz tasdiqlandi';
  end if;

  -- 14c) Javob kech keldi; yozilgan manzil almashmaydi
  update public.orders set region = 'Toshkent shahri', district = 'Chilonzor tumani', address = 'Eski' where id = v_o;
  perform public.save_agent_result(v_ws, 'r41', null, 'confirmed', 'Yangi', null, null, t0 + interval '30 seconds');
  if not exists (select 1 from public.orders where id = v_o and fulfillment_status = 'confirmed' and address = 'Eski') then
    raise exception 'M36B: kech javob yoki manzil xato';
  end if;

  -- 14d) Sotuvchi bekor qilgan bo'lsa agent qayta tiriltirmaydi; to'lov ketayotgan bo'lsa sotuvchiga qoldiradi
  perform public.apply_telegram_action(v_ws, v_o, 'cancel', 'seller:a@b.uz', null, 'refused');
  if public.agent_confirm_order(v_ws, v_o, gen_random_uuid(), null)
     or (select fulfillment_status from public.orders where id = v_o) <> 'cancelled' then
    raise exception 'M36B: bekor buyurtma tirildi';
  end if;
  v_o := pg_temp.mk_order(v_ws, '998902220042', 'payment_started', 'site', t0);
  v_c1 := gen_random_uuid();
  if public.agent_confirm_order(v_ws, v_o, v_c1, null)
     or (select payload ->> 'text' from public.outbox where dedupe_key = 'tg:reply:agent:' || v_c1::text) not like '%tasdiqlanmadi%' then
    raise exception 'M36B: to''lov paytida xato';
  end if;

  -- 11) Forma lidi: faqat auto_form yoqilganda, kind = form
  v_o := pg_temp.mk_order(v_ws, '998902220020', 'lead_captured', 'form', t0);
  v_o2 := pg_temp.mk_order(v_ws, '998902220021', 'lead_captured', 'site', t0);
  update public.integrations set config = config || '{"auto_form": false}' where workspace_id = v_ws;
  perform public.enqueue_due_agent_calls(50, t0);
  if exists (select 1 from public.agent_calls where order_id in (v_o, v_o2)) then
    raise exception 'M36B: auto_form o''chiq, lekin qo''ng''iroq ochildi';
  end if;
  update public.integrations set config = config || '{"auto_form": true}' where workspace_id = v_ws;

  -- 12) Tarif: Start va sinov davrida yopiq, Pro da ochiq
  update public.workspaces set plan = 'start' where id = v_ws;
  if public.enqueue_due_agent_calls(50, t0) <> 0 then raise exception 'M36B: Start tarifida ketdi'; end if;
  update public.workspaces set plan = 'pro', is_trial = true, access_until = '2027-01-10' where id = v_ws;
  if public.enqueue_due_agent_calls(50, t0) <> 0 then raise exception 'M36B: sinov davrida ketdi'; end if;
  update public.workspaces set is_trial = false where id = v_ws;

  -- 13) Sotuvchi qayta aloqa qo'ygan bo'lsa agent aralashmaydi
  update public.orders set callback_at = t0 + interval '1 day' where id = v_o;
  if public.enqueue_due_agent_calls(50, t0) <> 0 then raise exception 'M36B: callback_at bor, lekin ketdi'; end if;
  update public.orders set callback_at = null where id = v_o;
  perform public.enqueue_due_agent_calls(50, t0);
  if (select kind from public.agent_calls where order_id = v_o) is distinct from 'form' then
    raise exception 'M36B: forma lidiga qo''ng''iroq ochilmadi';
  end if;
  if exists (select 1 from public.agent_calls where order_id = v_o2) then
    raise exception 'M36B: saytdagi ochiq lidga erta qo''ng''iroq';
  end if;
  select id into v_c1 from public.agent_calls where order_id = v_o;
  select * into v_b from public.begin_agent_call(v_c1, t0);
  if v_b.action <> 'dial' or v_b.kind <> 'form' then raise exception 'M36B: forma begin %', v_b.action; end if;

  -- 7) Uzish: har queued buyurtmaga bitta hodisa va bitta telegram.edit
  v_o := pg_temp.mk_order(v_ws, '998902220030', 'abandoned', 'site', t0);
  perform public.enqueue_due_agent_calls(50, t0);
  select id into strict v_c1 from public.agent_calls where order_id = v_o and state = 'queued';
  if public.disconnect_gapi_integration(v_ws) < 1 then raise exception 'M36B: uzish hech narsani to''xtatmadi'; end if;
  if (select count(*) from public.outbox where dedupe_key = 'tg:edit:agent:disc:' || v_c1::text) <> 1
     or (select count(*) from public.order_events where order_id = v_o and type = 'agent_call' and to_value = 'skipped') <> 1 then
    raise exception 'M36B: uzishda karta yangilanmadi';
  end if;
  update public.integrations set status = 'connected' where workspace_id = v_ws;

  -- 4) Eski kalit bilan qilingan sinov yangi kalitga o'tmaydi (ikkala RPC)
  v_c1 := public.enqueue_agent_test_call(v_ws, '998901234567', t0);
  perform public.begin_agent_call(v_c1, t0);
  perform public.record_agent_call_state(v_ws, v_c1, 'dialing', 't1', 'tr1', null, null, null, null, null, false, 1, t0);
  update public.integrations set config = config || '{"key_version": "k2"}' where workspace_id = v_ws;
  perform public.save_agent_result(v_ws, 'tr1', null, 'confirmed', null, null, null, t0);
  perform public.record_agent_call_state(v_ws, v_c1, 'ended', 't1', 'tr1', 'x', 'agreed', null, 9, 1, false, 1, t0);
  perform public.save_agent_result(v_ws, 'tr1', null, 'confirmed', null, null, null, t0);
  if (select config ->> 'last_test_ok_at' from public.integrations where workspace_id = v_ws and provider = 'gapi') is not null then
    raise exception 'M36B: eski sinov yangi kalitga o''tdi';
  end if;
  v_c1 := public.enqueue_agent_test_call(v_ws, '998901234567', t0);
  perform public.begin_agent_call(v_c1, t0);
  perform public.record_agent_call_state(v_ws, v_c1, 'ended', 't2', 'tr2', 'x', 'agreed', null, 9, 1, false, 1, t0);
  perform public.save_agent_result(v_ws, 'tr2', null, 'refused', null, null, null, t0);
  if (select config ->> 'last_test_ok_at' from public.integrations where workspace_id = v_ws and provider = 'gapi') is null then
    raise exception 'M36B: o''z kalitidagi sinov hisoblanmadi';
  end if;

  -- 5) Sinov 15 daqiqada eskiradi
  delete from public.rate_limits where key like 'agent_test:%' || v_ws::text || '%';
  v_c1 := public.enqueue_agent_test_call(v_ws, '998901234567', t0);
  select * into v_b from public.begin_agent_call(v_c1, t0 + interval '14 minutes');
  if v_b.action <> 'dial' then raise exception 'M36B: 14 daqiqalik sinov: %', v_b.action; end if;
  select * into v_b from public.begin_agent_call(v_c1, t0 + interval '16 minutes');
  if v_b.action <> 'unknown_dial' or (select error_code from public.agent_calls where id = v_c1) <> 'unknown_dial'
     or (select test_phone from public.agent_calls where id = v_c1) is not null then
    raise exception 'M36B: dialing sinov eskirmadi';
  end if;
  v_c1 := public.enqueue_agent_test_call(v_ws, '998901234567', t0);
  select * into v_b from public.begin_agent_call(v_c1, t0 + interval '16 minutes');
  if v_b.action <> 'skip' or (select error_code from public.agent_calls where id = v_c1) <> 'test_expired'
     or (select test_phone from public.agent_calls where id = v_c1) is not null then
    raise exception 'M36B: navbatdagi sinov eskirmadi';
  end if;

  -- 8) Faol sahifa yo'q: sinov boshlanmaydi, limit sarflanmaydi
  update public.funnels set status = 'archived' where workspace_id = v_ws;
  for v_n in 1..4 loop
    begin
      perform public.enqueue_agent_test_call(v_ws, '998901234567', t0);
      raise exception 'M36B: sahifasiz sinov ketdi';
    exception when others then
      get stacked diagnostics v_err = message_text;
      if v_err <> 'NO_ACTIVE_FUNNEL' then raise exception 'M36B: kutilmagan xato %', v_err; end if;
    end;
  end loop;

  raise notice 'SMOKE_M36B_OK';
end $$;
rollback;
