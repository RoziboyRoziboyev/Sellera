-- M60: return_lead_order faqat bor buyurtmani qaytaradi, yangisini hech qachon ochmaydi
begin;
do $$
declare
  ws uuid := gen_random_uuid(); p uuid := gen_random_uuid(); f uuid := gen_random_uuid();
  o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid();
  a record; b record; n int;
  s text := substr(ws::text, 1, 8);

begin
  insert into public.workspaces (id, name, slug) values (ws, 'M60', 'm60-' || s);
  insert into public.products (id, workspace_id, name) values (p, ws, 'A');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (f, ws, p, 'm60-' || s, 'active', 10000, 2000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin)
  values (o1, ws, f, '1 dona', 1, 10000), (o2, ws, f, '2 dona', 2, 18000);

  -- 1) Ochiq buyurtma yo'q: rad etiladi, hech narsa yozilmaydi
  begin
    perform public.return_lead_order(ws, f, o1, 'm60-key-0' || s, 'm60t0' || s, 'Ali', '998901116001');
    raise exception 'M60: limitdan oshgan raqam yangi buyurtma ochdi';
  exception when others then
    if sqlerrm <> 'PHONE_LIMIT' then raise; end if;
  end;
  select (select count(*) from public.orders where workspace_id = ws)
       + (select count(*) from public.customers where workspace_id = ws)
       + (select count(*) from public.outbox where workspace_id = ws) into n;
  if n <> 0 then raise exception 'M60: rad etilgan so''rovdan % ta yozuv qoldi', n; end if;

  -- 2) Ochiq buyurtma: o'zi qaytadi, paket almashadi
  select * into a from public.create_lead_order(ws, f, o1, 'm60-key-1' || s, 'm60t1' || s, 'Ali', '998901116001');
  select * into b from public.return_lead_order(ws, f, o2, 'm60-key-2' || s, 'm60t2' || s, 'Ali', '998901116001');
  if b.order_id <> a.order_id or b.is_new or b.public_token <> a.public_token
     or (select total_tiyin from public.orders where id = a.order_id) <> 20000 then
    raise exception 'M60: ochiq buyurtma qaytmadi';
  end if;

  -- 3) 30 daqiqa o'tgan
  update public.orders set created_at = now() - interval '31 minutes' where id = a.order_id;
  begin
    perform public.return_lead_order(ws, f, o1, 'm60-key-3' || s, 'm60t3' || s, 'Ali', '998901116001');
    raise exception 'M60: muddati o''tgach yangi buyurtma ochildi';
  exception when others then
    if sqlerrm <> 'PHONE_LIMIT' then raise; end if;
  end;

  -- 4) Rasmiylashgan
  update public.orders set created_at = now() where id = a.order_id;
  perform public.place_cod_order(ws, a.order_id, 'Toshkent', 'Chilonzor', null, null, 0, 2000, 20000);
  begin
    perform public.return_lead_order(ws, f, o1, 'm60-key-4' || s, 'm60t4' || s, 'Ali', '998901116001');
    raise exception 'M60: rasmiylashgandan keyin yangi buyurtma ochildi';
  exception when others then
    if sqlerrm <> 'PHONE_LIMIT' then raise; end if;
  end;
  if (select count(*) from public.orders where workspace_id = ws) <> 1 then
    raise exception 'M60: buyurtmalar soni o''zgardi';
  end if;
end;
$$;
rollback;
