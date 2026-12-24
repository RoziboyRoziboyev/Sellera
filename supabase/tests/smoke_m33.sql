-- M33 SQL smoke: izoh/qayta aloqa, o'chirishda tozalash, Telegram'siz do'kon, keyin ulanish.
\set ON_ERROR_STOP on
begin;

do $$
declare
  v_ws uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_prod uuid := gen_random_uuid();
  v_fun uuid := gen_random_uuid();
  v_off uuid := gen_random_uuid();
  v_lead record;
  v_order uuid;
  v_order2 uuid;
  v_ord public.orders%rowtype;
  v_ob public.outbox%rowtype;
  v_pm jsonb;
  v_cnt int;
  v_fn text;
begin
  if public.schema_version() < 27 then
    raise exception 'SMOKE_M33_FAIL: schema_version >= 27 kutilgan';
  end if;
  foreach v_fn in array array[
    'public.set_order_followup(uuid,uuid,text,timestamptz,text)',
    'public.clear_followup_on_erase()',
    'public.requeue_leads_on_telegram_connect()',
    'public.is_order_tg_lost(bigint,timestamptz,text)',
    'public.outbox_complete(bigint,text)'
  ] loop
    if has_function_privilege('anon', v_fn, 'EXECUTE')
       or has_function_privilege('authenticated', v_fn, 'EXECUTE') then
      raise exception 'SMOKE_M33_FAIL: % ochiq', v_fn;
    end if;
  end loop;

  insert into public.workspaces (id, name, slug)
  values (v_ws, 'M33', 'm33-' || substr(v_ws::text, 1, 8)),
         (v_other, 'M33 b', 'm33b-' || substr(v_other::text, 1, 8));
  insert into public.products (id, workspace_id, name) values (v_prod, v_ws, 'P');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (v_fun, v_ws, v_prod, 'm33-f-' || substr(v_fun::text, 1, 8), 'active', 20000000, 3000000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin, is_default, sort)
  values (v_off, v_ws, v_fun, '1 dona', 1, 20000000, true, 0);
  select * into v_lead from public.create_lead_order(v_ws, v_fun, v_off, 'm33a' || v_ws, 'm33ta' || v_ws, 'Ali', '998903300001');
  v_order := v_lead.order_id;
  select * into v_lead from public.create_lead_order(v_ws, v_fun, v_off, 'm33b' || v_ws, 'm33tb' || v_ws, 'Vali', '998903300002');
  v_order2 := v_lead.order_id;

  -- 1) Izoh va vaqt
  if not public.set_order_followup(v_ws, v_order, '  kechqurun  ', now() + interval '2 hours', 'seller:x') then
    raise exception 'SMOKE_M33_FAIL: changed=true kutilgan';
  end if;
  select * into v_ord from public.orders where id = v_order;
  if v_ord.operator_note <> 'kechqurun' or v_ord.callback_at is null or v_ord.fulfillment_status <> 'new' then
    raise exception 'SMOKE_M33_FAIL: izoh yoki vaqt saqlanmadi';
  end if;
  if public.set_order_followup(v_ws, v_order, 'kechqurun', v_ord.callback_at, 'seller:x') then
    raise exception 'SMOKE_M33_FAIL: o''zgarishsiz changed=false kutilgan';
  end if;
  select count(*) into v_cnt from public.order_events
  where order_id = v_order and type = 'followup' and data::text not like '%kechqurun%';
  if v_cnt <> 1 then
    raise exception 'SMOKE_M33_FAIL: bitta matnsiz hodisa kutilgan, %', v_cnt;
  end if;

  -- 2) Rad holatlari
  begin
    perform public.set_order_followup(v_other, v_order, 'x', null, 'seller:x');
    raise exception 'SMOKE_M33_FAIL: begona do''kon yozdi';
  exception when others then
    if sqlerrm not like '%ORDER_NOT_FOUND%' then raise; end if;
  end;
  begin
    perform public.set_order_followup(v_ws, v_order, 'x', now() - interval '1 minute', 'seller:x');
    raise exception 'SMOKE_M33_FAIL: o''tgan vaqt qabul qilindi';
  exception when others then
    if sqlerrm not like '%INVALID_CALLBACK%' then raise; end if;
  end;
  begin
    perform public.set_order_followup(v_ws, v_order, repeat('a', 501), null, 'seller:x');
    raise exception 'SMOKE_M33_FAIL: 501 belgi qabul qilindi';
  exception when others then
    if sqlerrm not like '%INVALID_NOTE%' then raise; end if;
  end;

  -- 3) Kabinetdan to'liq yo'l: lid → tasdiq (COD) → jo'natildi → yetkazildi (Telegram ID'siz, bir marta)
  perform public.apply_telegram_action(v_ws, v_order2, 'confirm', 'seller:x', null, null);
  begin
    perform public.set_order_followup(v_ws, v_order2, null, now() + interval '1 hour', 'seller:x');
    raise exception 'SMOKE_M33_FAIL: tasdiqlangan buyurtmaga vaqt qo''yildi';
  exception when others then
    if sqlerrm not like '%CALLBACK_CLOSED%' then raise; end if;
  end;
  perform public.set_order_followup(v_ws, v_order2, 'izoh', null, 'seller:x');
  perform public.apply_fulfillment_action(v_ws, v_order2, 'ship', 'seller:x', null, null);
  perform public.apply_fulfillment_action(v_ws, v_order2, 'deliver', 'seller:x', null, null);
  perform public.apply_fulfillment_action(v_ws, v_order2, 'deliver', 'seller:x', null, null);
  select * into v_ord from public.orders where id = v_order2;
  select count(*) into v_cnt from public.payments where order_id = v_order2;
  if v_ord.fulfillment_status <> 'delivered' or v_ord.payment_status <> 'paid' or v_cnt <> 1 then
    raise exception 'SMOKE_M33_FAIL: delivered/paid/1 to''lov kutilgan: % % %', v_ord.fulfillment_status, v_ord.payment_status, v_cnt;
  end if;

  -- 4) Telegram'siz: xabar no_chat bilan yopiladi, lid "yo'qolgan" emas
  update public.orders set created_at = now() - interval '10 minutes' where workspace_id = v_ws;
  perform public.outbox_complete(id, 'no_chat') from public.outbox
  where workspace_id = v_ws and topic like 'telegram.%';
  v_pm := public.pilot_metrics(v_ws, now() - interval '1 day', now() + interval '1 minute');
  if (v_pm ->> 'tg_lost')::int <> 0 then
    raise exception 'SMOKE_M33_FAIL: tg_lost=0 kutilgan, %', v_pm ->> 'tg_lost';
  end if;
  select * into v_ob from public.outbox where dedupe_key = 'tg:new:' || v_order;
  if v_ob.status <> 'done' or v_ob.done_at is not null then
    raise exception 'SMOKE_M33_FAIL: no_chat da done_at bo''lmasligi kerak';
  end if;

  -- 5) Guruh ulansa ochiq lid navbatga qaytadi, yakunlangani emas
  update public.workspaces set telegram_chat_id = -100330001 where id = v_ws;
  select status into v_fn from public.outbox where dedupe_key = 'tg:new:' || v_order;
  if v_fn <> 'pending' then raise exception 'SMOKE_M33_FAIL: ochiq lid navbatga qaytmadi'; end if;
  select status into v_fn from public.outbox where dedupe_key = 'tg:new:' || v_order2;
  if v_fn <> 'done' then raise exception 'SMOKE_M33_FAIL: yakunlangan lid qayta yuborildi'; end if;
  select count(*) into v_cnt from public.outbox
  where workspace_id = v_ws and status = 'pending' and topic like 'telegram.%';
  if v_cnt <> 1 then raise exception 'SMOKE_M33_FAIL: 1 ta pending kutilgan, %', v_cnt; end if;

  -- 6) Mijoz o'chirilsa izoh ham o'chadi
  perform public.erase_customer_data('998903300001', 'admin@sellera.uz', false);
  select * into v_ord from public.orders where id = v_order;
  if v_ord.customer_phone <> '000000000000' or v_ord.operator_note is not null or v_ord.callback_at is not null then
    raise exception 'SMOKE_M33_FAIL: o''chirishdan keyin izoh qoldi';
  end if;
  begin
    perform public.set_order_followup(v_ws, v_order, 'x', null, 'seller:x');
    raise exception 'SMOKE_M33_FAIL: o''chirilgan mijozga izoh yozildi';
  exception when others then
    if sqlerrm not like '%CUSTOMER_ERASED%' then raise; end if;
  end;

  raise notice 'smoke_m33 OK';
end $$;

rollback;
