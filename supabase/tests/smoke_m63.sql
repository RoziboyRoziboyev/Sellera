-- M63: COD undiruvi, yetkazishni takrorlash va qaytarish qaydi (sxema o'zgarmaydi)
begin;
do $$
declare
  w uuid := gen_random_uuid(); p uuid := gen_random_uuid(); f uuid := gen_random_uuid();
  o uuid := gen_random_uuid(); u uuid := gen_random_uuid();
  s text := substr(w::text, 1, 8);
  cod_id uuid; pre_id uuid; ret_id uuid; i int;
begin
  insert into auth.users(id) values (u);
  insert into public.workspaces(id, name, slug) values (w, 'M63', 'm63-' || s);
  insert into public.workspace_members(workspace_id, user_id, role) values (w, u, 'owner');
  insert into public.products(id, workspace_id, name) values (p, w, 'M63');
  insert into public.funnels(id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (f, w, p, 'm63-' || s, 'active', 15000000, 0);
  insert into public.funnel_offers(id, workspace_id, funnel_id, title, quantity, price_tiyin)
  values (o, w, f, '1 dona', 1, 15000000);

  select order_id into cod_id from public.create_lead_order(w, f, o, 'm63-a' || s, 'm63ta' || s, 'A', '998901630001');
  select order_id into pre_id from public.create_lead_order(w, f, o, 'm63-b' || s, 'm63tb' || s, 'B', '998901630002');
  select order_id into ret_id from public.create_lead_order(w, f, o, 'm63-c' || s, 'm63tc' || s, 'C', '998901630003');
  perform public.place_cod_order(w, x, 'Toshkent shahri', 'Chilonzor tumani', null, null, 0, 0, 15000000)
  from unnest(array[cod_id, pre_id, ret_id]) x;

  -- 40 000 so'm oldindan to'langan ikki buyurtma
  insert into public.payments(workspace_id, order_id, provider, kind, amount_tiyin, state, provider_txn_id, paid_at)
  select w, x, 'atmos', 'prepay', 4000000, 'paid', 'm63-' || x::text, now() from unnest(array[pre_id, ret_id]) x;
  update public.orders set payment_status = 'partially_paid', paid_tiyin = 4000000, payment_method = 'atmos_prepay', prepay_tiyin = 4000000
  where id in (pre_id, ret_id);
  if (select cod_tiyin from public.orders where id = cod_id) <> 15000000
    or (select cod_tiyin from public.orders where id = pre_id) <> 11000000 then
    raise exception 'undiriladigan summa';
  end if;

  perform public.apply_telegram_action(w, x, 'confirm', 'seller:m63', null, null),
          public.apply_fulfillment_action(w, x, 'ship', 'seller:m63', null, null)
  from unnest(array[cod_id, pre_id, ret_id]) x;

  -- Yetkazish ikki marta: to'lov va Purchase bittadan
  for i in 1..2 loop
    perform public.apply_fulfillment_action(w, cod_id, 'deliver', 'seller:m63', null, null);
    perform public.apply_fulfillment_action(w, pre_id, 'deliver', 'seller:m63', null, null);
  end loop;
  if (select array_agg(amount_tiyin order by amount_tiyin) from public.payments
      where order_id in (cod_id, pre_id) and provider = 'cash') <> array[11000000, 15000000]::bigint[] then
    raise exception 'naqd to''lov takrorlandi yoki summasi xato';
  end if;
  if (select count(*) from public.outbox where dedupe_key in ('capi:Purchase:' || cod_id, 'capi:Purchase:' || pre_id)) <> 2
    or exists (select 1 from public.orders where id in (cod_id, pre_id) and (cod_tiyin <> 0 or paid_tiyin <> total_tiyin)) then
    raise exception 'Purchase yoki yakuniy summa';
  end if;

  -- Qaytgan: 15 000 qayd, takror so'rov va 40 000 dan ortig'i rad
  perform public.apply_fulfillment_action(w, ret_id, 'return', 'seller:m63', null, null);
  if exists (select 1 from public.payments where order_id = ret_id and provider = 'cash') then
    raise exception 'qaytgan buyurtmada naqd to''lov';
  end if;
  if not public.record_manual_refund(w, ret_id, u, 0, 1500000) then raise exception 'qayd'; end if;
  if public.record_manual_refund(w, ret_id, u, 0, 1500000)
    or public.record_manual_refund(w, ret_id, u, 1, 1500000)
    or public.record_manual_refund(w, ret_id, u, 1, 4000100) then
    raise exception 'takror yoki ortiqcha qaytarish o''tdi';
  end if;
  if (select paid_tiyin - manual_refund_tiyin from public.orders where id = ret_id) <> 2500000
    or (select count(*) from public.order_events where order_id = ret_id and type = 'manual_refund') <> 1 then
    raise exception 'qaytarish qoldig''i';
  end if;

  -- Yakuniy holat: keyingi bosish hech narsani o'zgartirmaydi
  if (select changed from public.apply_fulfillment_action(w, cod_id, 'return', 'seller:m63', null, null))
    or (select changed from public.apply_fulfillment_action(w, ret_id, 'deliver', 'seller:m63', null, null))
    or (select fulfillment_status || paid_tiyin from public.orders where id = cod_id) <> 'delivered15000000'
    or (select fulfillment_status || paid_tiyin from public.orders where id = ret_id) <> 'returned4000000' then
    raise exception 'yakuniy holat o''zgardi';
  end if;
end $$;
rollback;
select 'smoke_m63 OK';
