-- M47: paket almashtirish, dublikat faqat bitta voronkada, tegilgan buyurtma o'zgarmaydi
begin;
do $$
declare
  ws uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid(); p2 uuid := gen_random_uuid();
  f1 uuid := gen_random_uuid(); f2 uuid := gen_random_uuid();
  o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid(); o3 uuid := gen_random_uuid();
  a record; b record; c record; r public.orders%rowtype;
  s text := substr(ws::text, 1, 8);
begin
  insert into public.workspaces (id, name, slug) values (ws, 'M47', 'm47-' || s);
  insert into public.products (id, workspace_id, name) values (p1, ws, 'A'), (p2, ws, 'B');
  insert into public.funnels (id, workspace_id, product_id, slug, status, price_tiyin, delivery_fee_tiyin)
  values (f1, ws, p1, 'm47a-' || s, 'active', 10000, 2000), (f2, ws, p2, 'm47b-' || s, 'active', 30000, 2000);
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin)
  values (o1, ws, f1, '1 dona', 1, 10000), (o2, ws, f1, '2 dona', 2, 18000), (o3, ws, f2, '1 dona', 1, 30000);

  -- 1) Boshqa paket: o'sha buyurtma, yangi narx, yetkazish lid paytidagicha
  select * into a from public.create_lead_order(ws, f1, o1, 'm47-key-1' || s, 'm47t1' || s, 'Ali', '998901114701');
  update public.funnels set delivery_fee_tiyin = 5000 where id = f1;
  select * into b from public.create_lead_order(ws, f1, o2, 'm47-key-2' || s, 'm47t2' || s, 'Ali', '998901114701');
  select * into r from public.orders where id = a.order_id;
  if b.order_id <> a.order_id or b.is_new or b.public_token <> a.public_token then
    raise exception 'M47: takror lid yangi buyurtma ochdi';
  end if;
  if r.offer_id <> o2 or r.quantity <> 2 or r.subtotal_tiyin <> 18000 or r.delivery_fee_tiyin <> 2000
     or r.lead_delivery_fee_tiyin <> 2000 or r.total_tiyin <> 20000 or r.cod_tiyin <> 20000 then
    raise exception 'M47: paket almashmadi (%, %, %)', r.quantity, r.subtotal_tiyin, r.total_tiyin;
  end if;
  if (select count(*) from public.order_events where order_id = a.order_id and type = 'offer') <> 1
     or (select count(*) from public.outbox where order_id = a.order_id and dedupe_key like '%:offer:%') <> 2
     or (select count(*) from public.outbox where order_id = a.order_id and topic = 'capi.send') <> 1 then
    raise exception 'M47: tarix yoki navbat noto''g''ri';
  end if;

  -- 2) Xuddi shu paket yoki xuddi shu kalit: hech narsa o'zgarmaydi
  perform public.create_lead_order(ws, f1, o2, 'm47-key-3' || s, 'm47t3' || s, 'Ali', '998901114701');
  if (select count(*) from public.order_events where order_id = a.order_id and type = 'offer') <> 1 then
    raise exception 'M47: bir xil paketda ham hodisa yozildi';
  end if;

  -- 3) COD yangi narx bilan o'tadi, keyingi ariza yangi buyurtma
  perform public.place_cod_order(ws, a.order_id, 'Toshkent', 'Chilonzor', null, null, 0, 2000, 20000);
  select * into c from public.create_lead_order(ws, f1, o1, 'm47-key-4' || s, 'm47t4' || s, 'Ali', '998901114701');
  if not c.is_new then raise exception 'M47: rasmiylashgan buyurtma qaytdi'; end if;
  if (select offer_id from public.orders where id = a.order_id) <> o2 then
    raise exception 'M47: rasmiylashgan buyurtma o''zgardi';
  end if;

  -- 4) Boshqa mahsulot: alohida lid
  select * into b from public.create_lead_order(ws, f2, o3, 'm47-key-5' || s, 'm47t5' || s, 'Ali', '998901114701');
  if not b.is_new or (select funnel_id from public.orders where id = b.order_id) <> f2 then
    raise exception 'M47: boshqa mahsulotga lid yozilmadi';
  end if;

  -- 5) To'lov boshlangan yoki operator tekkan buyurtma o'zgarmaydi
  perform public.start_payment(ws, c.order_id, 'full', 15000, 0, 5000, 15000, 0);
  perform public.create_lead_order(ws, f1, o2, 'm47-key-6' || s, 'm47t6' || s, 'Ali', '998901114701');
  if (select offer_id from public.orders where id = c.order_id) <> o1 then
    raise exception 'M47: to''lovi boshlangan buyurtma o''zgardi';
  end if;
  update public.orders set fulfillment_status = 'confirmed' where id = b.order_id;
  insert into public.funnel_offers (id, workspace_id, funnel_id, title, quantity, price_tiyin)
  values (gen_random_uuid(), ws, f2, '3 dona', 3, 80000);
  perform public.create_lead_order(ws, f2, (select id from public.funnel_offers where funnel_id = f2 and quantity = 3),
    'm47-key-7' || s, 'm47t7' || s, 'Ali', '998901114701');
  if (select offer_id from public.orders where id = b.order_id) <> o3 then
    raise exception 'M47: tasdiqlangan buyurtma o''zgardi';
  end if;
  raise notice 'smoke_m47 OK';
end;
$$;
rollback;
