-- M62: amal va izoh faqat sahifa ochilgandan beri buyurtma o'zgarmagan bo'lsa o'tadi
begin;
do $$
declare
  ws uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  p uuid := gen_random_uuid(); f uuid := gen_random_uuid(); o1 uuid := gen_random_uuid();
  a record; r record; ord public.orders%rowtype;
  upd bigint := 620000000 + floor(random() * 1000000)::bigint;
  s text := substr(ws::text, 1, 8);
  cb timestamptz;
  v int;
begin
  insert into public.workspaces (id, name, slug) values (ws, 'M62', 'm62-' || s), (other, 'M62b', 'm62b-' || s);
  insert into public.products (id, workspace_id, name) values (p, ws, 'A');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (f, ws, p, 'm62-' || s, 'active', 10000, 2000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin)
  values (o1, ws, f, '1 dona', 1, 10000);
  select * into a from public.create_lead_order(ws, f, o1, 'm62-key-1' || s, 'm62t1' || s, 'Ali', '998901116201');
  perform public.place_cod_order(ws, a.order_id, 'Toshkent', 'Chilonzor', null, null, 0, 2000, 12000);

  -- Rasmiylashtirish versiyani oshiradi (lead → placed), takror yozuv oshirmaydi
  select status_version into v from public.orders where id = a.order_id;
  if v <> 1 then raise exception 'M62: rasmiylashgach versiya 1 kutilgan, %', v; end if;
  update public.orders set customer_comment = 'x', status_version = 99 where id = a.order_id;
  if (select status_version from public.orders where id = a.order_id) <> 1 then
    raise exception 'M62: versiya begona yozuvda o''zgardi';
  end if;

  -- 1) Begona do'kon va versiyasiz kabinet so'rovi
  begin
    perform public.apply_operator_action(other, a.order_id, 'confirm', 'seller:x', 1);
    raise exception 'M62: begona do''kon amali o''tdi';
  exception when others then if sqlerrm <> 'ORDER_NOT_FOUND' then raise; end if; end;
  begin
    perform public.apply_operator_action(ws, a.order_id, 'confirm', 'seller:x', null);
    raise exception 'M62: versiyasiz amal o''tdi';
  exception when others then if sqlerrm <> 'EXPECTED_VERSION_REQUIRED' then raise; end if; end;

  -- 2) Tasdiq o'tadi, eskirgan "bekor" o'tmaydi va karta yangilanishga qo'yiladi
  select * into r from public.apply_operator_action(ws, a.order_id, 'confirm', 'seller:x', 1);
  if not r.changed or r.to_status <> 'confirmed' then raise exception 'M62: tasdiq o''tmadi'; end if;
  foreach v in array array[1, null] loop
    upd := upd + 1;
    select * into r from public.apply_operator_action(ws, a.order_id, 'cancel', 'telegram:y', v, 'expensive', 7, upd);
    if r.changed or r.duplicate or not r.stale or r.to_status <> 'confirmed' then
      raise exception 'M62: eskirgan bekor o''tdi (%)', v;
    end if;
    if not exists (select 1 from public.outbox where dedupe_key = 'tg:edit:stale:' || a.order_id || ':' || upd) then
      raise exception 'M62: eskirgan karta yangilanishga qo''yilmadi';
    end if;
  end loop;
  select * into ord from public.orders where id = a.order_id;
  if ord.fulfillment_status <> 'confirmed' or ord.cancel_reason is not null or ord.status_version <> 2 then
    raise exception 'M62: buyurtma o''zgardi';
  end if;

  -- 3) Mos versiya: Telegram update'i bir marta; ikki bosishli "yetkazildi" ishlaydi
  upd := upd + 1;
  select * into r from public.apply_operator_action(ws, a.order_id, 'cancel_ask', 'telegram:y', 2, null, 7, upd);
  if not r.changed then raise exception 'M62: cancel_ask o''tmadi'; end if;
  select * into r from public.apply_operator_action(ws, a.order_id, 'cancel_ask', 'telegram:y', 2, null, 7, upd);
  if r.changed or not r.duplicate then raise exception 'M62: takror update ikki marta o''tdi'; end if;
  select * into r from public.apply_operator_action(ws, a.order_id, 'ship', 'seller:x', 2);
  if not r.changed or r.to_status <> 'shipped' then raise exception 'M62: jo''natildi o''tmadi'; end if;
  select * into r from public.apply_operator_action(ws, a.order_id, 'deliver', 'telegram:y', 3, null, 7, upd + 1);
  if not r.armed or r.changed then raise exception 'M62: birinchi bosish armed bo''lmadi'; end if;
  select * into r from public.apply_operator_action(ws, a.order_id, 'deliver', 'telegram:y', 3, null, 7, upd + 2);
  if not r.changed or r.to_status <> 'delivered' then raise exception 'M62: yetkazildi o''tmadi'; end if;

  -- 3a) 0022 bilan: new → cancelled → xaridor COD → new. Holat bir xil, versiya boshqa
  select * into a from public.create_lead_order(ws, f, o1, 'm62-key-3' || s, 'm62t3' || s, 'Guli', '998901116203');
  select status_version into v from public.orders where id = a.order_id;
  perform public.apply_operator_action(ws, a.order_id, 'cancel', 'seller:x', v, 'no_answer');
  perform public.place_cod_order(ws, a.order_id, 'Toshkent', 'Chilonzor', null, null, 0, 2000, 12000);
  select * into ord from public.orders where id = a.order_id;
  if ord.fulfillment_status <> 'new' or ord.stage <> 'placed' or ord.status_version <> v + 2 then
    raise exception 'M62: qayta tiklash versiyani oshirmadi (%, %, %)', ord.fulfillment_status, ord.stage, ord.status_version;
  end if;
  foreach v in array array[v, v + 1] loop
    select * into r from public.apply_operator_action(ws, a.order_id, 'cancel', 'seller:x', v, 'no_answer');
    if r.changed or not r.stale then raise exception 'M62: qayta tiklangan buyurtmani eski sahifa yopdi'; end if;
  end loop;
  select * into r from public.apply_operator_action(ws, a.order_id, 'confirm', 'seller:x', ord.status_version);
  if not r.changed then raise exception 'M62: qayta tiklangan buyurtma tasdiqlanmadi'; end if;
  if (select count(*) from public.order_events where order_id = a.order_id and data->>'reason' = 'customer_returned') <> 1 then
    raise exception 'M62: 0022 hodisasi yozilmadi';
  end if;

  -- 4) Izoh
  select * into a from public.create_lead_order(ws, f, o1, 'm62-key-2' || s, 'm62t2' || s, 'Vali', '998901116202');
  cb := date_trunc('minute', now()) + interval '2 hours';
  if not public.save_order_followup(ws, a.order_id, 'bir', cb, '', null, 'seller:x') then
    raise exception 'M62: izoh saqlanmadi';
  end if;
  begin
    perform public.save_order_followup(ws, a.order_id, 'ikki', null, '', null, 'seller:y');
    raise exception 'M62: eskirgan izoh ustidan yozdi';
  exception when others then if sqlerrm <> 'FOLLOWUP_CONFLICT' then raise; end if; end;

  -- O'tib ketgan, soniyali vaqt: tegilmasa o'zi qoladi va izohni to'smaydi
  update public.orders set callback_at = cb - interval '5 hours' + interval '17 seconds' where id = a.order_id;
  if not public.save_order_followup(ws, a.order_id, 'uch', cb - interval '5 hours', 'bir', cb - interval '5 hours', 'seller:y') then
    raise exception 'M62: o''tib ketgan vaqtda izoh saqlanmadi';
  end if;
  select * into ord from public.orders where id = a.order_id;
  if ord.operator_note <> 'uch' or ord.callback_at <> cb - interval '5 hours' + interval '17 seconds' then
    raise exception 'M62: vaqt o''zgarib ketdi';
  end if;
end;
$$;
rollback;
