-- M62: amal va izoh faqat sahifadagi holat o'zgarmagan bo'lsa o'tadi
begin;
do $$
declare
  ws uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  p uuid := gen_random_uuid(); f uuid := gen_random_uuid(); o1 uuid := gen_random_uuid();
  a record; r record; ord public.orders%rowtype;
  upd bigint := 620000000 + floor(random() * 1000000)::bigint;
  s text := substr(ws::text, 1, 8);
  cb timestamptz;
begin
  insert into public.workspaces (id, name, slug) values (ws, 'M62', 'm62-' || s), (other, 'M62b', 'm62b-' || s);
  insert into public.products (id, workspace_id, name) values (p, ws, 'A');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (f, ws, p, 'm62-' || s, 'active', 10000, 2000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin)
  values (o1, ws, f, '1 dona', 1, 10000);
  select * into a from public.create_lead_order(ws, f, o1, 'm62-key-1' || s, 'm62t1' || s, 'Ali', '998901116201');
  perform public.place_cod_order(ws, a.order_id, 'Toshkent', 'Chilonzor', null, null, 0, 2000, 12000);

  -- 1) Begona do'kon va holatsiz so'rov
  begin
    perform public.apply_operator_action(other, a.order_id, 'confirm', 'seller:x', 'new');
    raise exception 'M62: begona do''kon amali o''tdi';
  exception when others then if sqlerrm <> 'ORDER_NOT_FOUND' then raise; end if; end;
  begin
    perform public.apply_operator_action(ws, a.order_id, 'confirm', 'seller:x', null);
    raise exception 'M62: holatsiz amal o''tdi';
  exception when others then if sqlerrm <> 'EXPECTED_STATUS_REQUIRED' then raise; end if; end;

  -- 2) Tasdiq o'tadi, eskirgan "bekor" o'tmaydi
  select * into r from public.apply_operator_action(ws, a.order_id, 'confirm', 'seller:x', 'new');
  if not r.changed or r.to_status <> 'confirmed' then raise exception 'M62: tasdiq o''tmadi'; end if;
  select * into r from public.apply_operator_action(ws, a.order_id, 'cancel', 'telegram:y', 'new', 'expensive', upd);
  if r.changed or r.duplicate or r.to_status <> 'confirmed' then raise exception 'M62: eskirgan bekor o''tdi'; end if;
  select * into ord from public.orders where id = a.order_id;
  if ord.fulfillment_status <> 'confirmed' or ord.cancel_reason is not null then
    raise exception 'M62: buyurtma o''zgardi';
  end if;

  -- 3) Mos holat: Telegram update'i bir marta
  select * into r from public.apply_operator_action(ws, a.order_id, 'cancel_ask', 'telegram:y', 'confirmed', null, upd);
  if not r.changed then raise exception 'M62: cancel_ask o''tmadi'; end if;
  select * into r from public.apply_operator_action(ws, a.order_id, 'cancel_ask', 'telegram:y', 'confirmed', null, upd);
  if r.changed or not r.duplicate then raise exception 'M62: takror update ikki marta o''tdi'; end if;
  select * into r from public.apply_operator_action(ws, a.order_id, 'ship', 'seller:x', 'confirmed');
  if not r.changed or r.to_status <> 'shipped' then raise exception 'M62: jo''natildi o''tmadi'; end if;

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
