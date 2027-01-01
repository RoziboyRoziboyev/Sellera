-- M47: xaridor orqaga qaytib boshqa paket tanlasa, buyurtma yangi paketga o'tadi;
-- boshqa mahsulotga qoldirilgan ariza 30 daqiqalik dublikat hisoblanmaydi.
-- create_lead_order: 0003 dagi ta'rif, faqat 3-4-bandlar o'zgargan. Imzo o'zgarmaydi.

create or replace function public.create_lead_order(
  p_workspace_id uuid,
  p_funnel_id uuid,
  p_offer_id uuid,
  p_idempotency_key text,
  p_public_token text,
  p_customer_name text,
  p_customer_phone text,
  p_utm_source text default null,
  p_utm_medium text default null,
  p_utm_campaign text default null,
  p_utm_content text default null,
  p_utm_term text default null,
  p_fb_campaign_id text default null,
  p_fb_adset_id text default null,
  p_fb_ad_id text default null,
  p_fbclid text default null,
  p_fbc text default null,
  p_fbp text default null,
  p_client_ip inet default null,
  p_user_agent text default null,
  p_landing_url text default null
)
returns table (
  order_id uuid,
  public_token text,
  "number" bigint,
  is_new boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_product_id uuid;
  v_delivery_fee_tiyin bigint;
  v_quantity int;
  v_subtotal_tiyin bigint;
  v_total_tiyin bigint;
  v_customer_id uuid;
  v_existing public.orders%rowtype;
  v_order_id uuid;
  v_public_token text;
  v_number bigint;
  v_created_at timestamptz;
  v_epoch_ms bigint;
begin
  -- Advisory lock tartibi doim bir xil: avval telefon, keyin idempotency_key.
  perform pg_advisory_xact_lock(
    hashtextextended(p_workspace_id::text || ':ph:' || p_customer_phone, 0)
  );
  perform pg_advisory_xact_lock(
    hashtextextended(p_workspace_id::text || ':idem:' || p_idempotency_key, 0)
  );

  -- 1. Faol voronkani tekshirish (workspace_id filtri majburiy).
  select f.product_id, f.delivery_fee_tiyin
    into v_product_id, v_delivery_fee_tiyin
  from public.funnels f
  where f.id = p_funnel_id
    and f.workspace_id = p_workspace_id
    and f.status = 'active';

  if not found then
    raise exception 'FUNNEL_INACTIVE' using errcode = 'P0002';
  end if;

  -- 2. Paket narxini serverdan (bazadan) olish.
  select fo.quantity, fo.price_tiyin
    into v_quantity, v_subtotal_tiyin
  from public.funnel_offers fo
  where fo.id = p_offer_id
    and fo.funnel_id = p_funnel_id
    and fo.workspace_id = p_workspace_id;

  if not found then
    raise exception 'OFFER_NOT_FOUND' using errcode = 'P0002';
  end if;

  v_total_tiyin := v_subtotal_tiyin + v_delivery_fee_tiyin;

  -- 3. Shu urinishning o'zi (idempotency_key) yoki 30 daqiqa ichidagi tugallanmagan buyurtma.
  --    Dublikat faqat SHU voronkada qidiriladi: boshqa mahsulotga ariza alohida lid.
  select o.* into v_existing
  from public.orders o
  where o.workspace_id = p_workspace_id
    and o.idempotency_key = p_idempotency_key
  for update;

  if not found then
    select o.* into v_existing
    from public.orders o
    where o.workspace_id = p_workspace_id
      and o.customer_phone = p_customer_phone
      and o.funnel_id = p_funnel_id
      and o.stage <> 'placed'
      and o.created_at >= now() - interval '30 minutes'
    order by o.created_at desc
    limit 1
    for update;
  end if;

  if v_existing.id is not null then
    -- 4. Xaridor orqaga qaytib boshqa paket tanlagan. Paket faqat hali hech kim tegmagan va to'lovi
    --    boshlanmagan buyurtmada almashadi; yetkazish narxi lid paytidagicha qoladi (M13).
    if v_existing.offer_id is distinct from p_offer_id
       and v_existing.funnel_id = p_funnel_id
       and v_existing.stage in ('lead_captured', 'checkout_opened', 'abandoned')
       and v_existing.payment_status = 'unpaid'
       and v_existing.fulfillment_status = 'new'
       and not exists (
         select 1 from public.payments p
         where p.workspace_id = p_workspace_id
           and p.order_id = v_existing.id
       )
    then
      update public.orders o
      set
        offer_id = p_offer_id,
        quantity = v_quantity,
        subtotal_tiyin = v_subtotal_tiyin,
        discount_tiyin = 0,
        delivery_fee_tiyin = v_existing.lead_delivery_fee_tiyin,
        total_tiyin = v_subtotal_tiyin + v_existing.lead_delivery_fee_tiyin,
        prepay_tiyin = 0,
        updated_at = now()
      where o.id = v_existing.id
        and o.workspace_id = p_workspace_id;

      insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor, data)
      values (
        p_workspace_id, v_existing.id, 'offer',
        v_existing.quantity::text, v_quantity::text, 'system',
        jsonb_build_object(
          'from_offer_id', v_existing.offer_id,
          'offer_id', p_offer_id,
          'total_tiyin', v_subtotal_tiyin + v_existing.lead_delivery_fee_tiyin
        )
      );

      v_epoch_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
      insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
      values
        (
          p_workspace_id, 'telegram.edit', v_existing.id,
          jsonb_build_object('order_id', v_existing.id, 'reason', 'offer'),
          'tg:edit:offer:' || v_existing.id::text || ':' || v_epoch_ms::text
        ),
        (
          p_workspace_id, 'crm.update', v_existing.id,
          jsonb_build_object('order_id', v_existing.id, 'reason', 'offer'),
          'crm:upd:offer:' || v_existing.id::text || ':' || v_epoch_ms::text
        )
      on conflict (dedupe_key) do nothing;
    end if;

    return query
    select v_existing.id, v_existing.public_token, v_existing.number, false;
    return;
  end if;

  -- 5. Xaridorni upsert qilish.
  insert into public.customers (workspace_id, phone, name)
  values (p_workspace_id, p_customer_phone, p_customer_name)
  on conflict (workspace_id, phone) do update
    set name = excluded.name
  returning id into v_customer_id;

  -- 6. Buyurtma yaratish.
  insert into public.orders (
    workspace_id,
    public_token,
    idempotency_key,
    funnel_id,
    product_id,
    customer_id,
    stage,
    payment_status,
    fulfillment_status,
    offer_id,
    quantity,
    subtotal_tiyin,
    discount_tiyin,
    delivery_fee_tiyin,
    total_tiyin,
    customer_name,
    customer_phone,
    utm_source,
    utm_medium,
    utm_campaign,
    utm_content,
    utm_term,
    fb_campaign_id,
    fb_adset_id,
    fb_ad_id,
    fbclid,
    fbc,
    fbp,
    client_ip,
    user_agent,
    landing_url
  )
  values (
    p_workspace_id,
    p_public_token,
    p_idempotency_key,
    p_funnel_id,
    v_product_id,
    v_customer_id,
    'lead_captured',
    'unpaid',
    'new',
    p_offer_id,
    v_quantity,
    v_subtotal_tiyin,
    0,
    v_delivery_fee_tiyin,
    v_total_tiyin,
    p_customer_name,
    p_customer_phone,
    p_utm_source,
    p_utm_medium,
    p_utm_campaign,
    p_utm_content,
    p_utm_term,
    p_fb_campaign_id,
    p_fb_adset_id,
    p_fb_ad_id,
    p_fbclid,
    p_fbc,
    p_fbp,
    p_client_ip,
    p_user_agent,
    p_landing_url
  )
  returning orders.id, orders.public_token, orders.number, orders.created_at
  into v_order_id, v_public_token, v_number, v_created_at;

  -- 7. Order event yozish.
  insert into public.order_events (
    workspace_id,
    order_id,
    type,
    from_value,
    to_value,
    actor,
    data
  )
  values (
    p_workspace_id,
    v_order_id,
    'stage',
    null,
    'lead_captured',
    'system',
    jsonb_build_object(
      'offer_id', p_offer_id,
      'quantity', v_quantity,
      'total_tiyin', v_total_tiyin
    )
  );

  -- 8. Outbox navbatiga 3 ta yozuv (dedupe_key bo'yicha dublikatsiz).
  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      p_workspace_id,
      'telegram.send',
      v_order_id,
      jsonb_build_object('order_id', v_order_id, 'kind', 'new'),
      'tg:new:' || v_order_id::text
    ),
    (
      p_workspace_id,
      'capi.send',
      v_order_id,
      jsonb_build_object(
        'order_id', v_order_id,
        'event_name', 'Lead',
        'event_id', v_order_id::text || ':Lead',
        'event_time', v_created_at,
        'value_tiyin', v_subtotal_tiyin
      ),
      'capi:Lead:' || v_order_id::text
    ),
    (
      p_workspace_id,
      'crm.upsert',
      v_order_id,
      jsonb_build_object('order_id', v_order_id),
      'crm:up:' || v_order_id::text
    )
  on conflict (dedupe_key) do nothing;

  return query
  select v_order_id, v_public_token, v_number, true;
end;
$$;

revoke all on function public.create_lead_order(
  uuid, uuid, uuid, text, text, text, text,
  text, text, text, text, text,
  text, text, text, text, text, text,
  inet, text, text
) from public, anon, authenticated;
grant execute on function public.create_lead_order(
  uuid, uuid, uuid, text, text, text, text,
  text, text, text, text, text,
  text, text, text, text, text, text,
  inet, text, text
) to service_role;

insert into public.schema_migrations (version, name)
values (33, '0033_m47_offer_switch')
on conflict (version) do nothing;
