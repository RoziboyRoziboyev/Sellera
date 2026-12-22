-- M27: Buyurtma yetkazish manzilini asoschi panelida kiritish va tahrirlash.

create function public.update_order_address(
  p_workspace_id uuid,
  p_order_id uuid,
  p_region text,
  p_district text,
  p_address text,
  p_comment text,
  p_expected_updated_at timestamptz,
  p_actor text
)
returns table (
  changed boolean,
  changed_fields text[],
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_region text := nullif(btrim(p_region), '');
  v_district text := nullif(btrim(p_district), '');
  v_address text := nullif(btrim(p_address), '');
  v_comment text := nullif(btrim(p_comment), '');
  v_actor text := coalesce(nullif(btrim(p_actor), ''), 'admin');
  v_order public.orders%rowtype;
  v_changed_fields text[] := '{}'::text[];
  v_new_updated_at timestamptz;
  v_event_id bigint;
begin
  -- 1) Uzunlik va majburiylik tekshiruvi
  if v_region is null
     or char_length(v_region) > 120
     or v_district is null
     or char_length(v_district) > 120
     or (v_address is not null and char_length(v_address) > 500)
     or (v_comment is not null and char_length(v_comment) > 500) then
    raise exception 'INVALID_ADDRESS' using errcode = '22023';
  end if;

  -- 2) Buyurtmani qulflash (qulflash tartibi: orders -> customers)
  select *
  into v_order
  from public.orders o
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'ORDER_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- 3) O'chirilgan mijoz tekshiruvi
  if v_order.customer_phone = '000000000000' then
    raise exception 'CUSTOMER_ERASED' using errcode = '22023';
  end if;

  -- 4) Holat tekshiruvi: faqat placed + (new | confirmed)
  if v_order.stage <> 'placed'
     or v_order.fulfillment_status not in ('new', 'confirmed') then
    raise exception 'INVALID_TRANSITION' using errcode = '22023';
  end if;

  -- 5) Optimistik qulf (timestamptz, ::text emas; 22023, 40001 emas)
  if p_expected_updated_at is null
     or v_order.updated_at is distinct from p_expected_updated_at then
    raise exception 'STALE_ORDER' using errcode = '22023';
  end if;

  -- 6) O'zgargan maydonlarni aniqlash
  if v_order.region is distinct from v_region then
    v_changed_fields := array_append(v_changed_fields, 'region');
  end if;
  if v_order.district is distinct from v_district then
    v_changed_fields := array_append(v_changed_fields, 'district');
  end if;
  if v_order.address is distinct from v_address then
    v_changed_fields := array_append(v_changed_fields, 'address');
  end if;
  if v_order.customer_comment is distinct from v_comment then
    v_changed_fields := array_append(v_changed_fields, 'comment');
  end if;

  if coalesce(cardinality(v_changed_fields), 0) = 0 then
    return query select false, '{}'::text[], v_order.updated_at;
    return;
  end if;

  -- 7) Bitta tranzaksiyada yangilash (manzil/izoh matni hodisa va outbox'ga yozilmaydi)
  update public.orders o
  set
    region = v_region,
    district = v_district,
    address = v_address,
    customer_comment = v_comment,
    updated_at = now()
  where o.id = p_order_id
    and o.workspace_id = p_workspace_id
  returning o.updated_at into v_new_updated_at;

  update public.customers c
  set
    region = v_region,
    district = v_district,
    address = v_address
  where c.id = v_order.customer_id
    and c.workspace_id = p_workspace_id;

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
    p_order_id,
    'address',
    null,
    null,
    v_actor,
    jsonb_build_object('fields', to_jsonb(v_changed_fields))
  )
  returning id into v_event_id;

  insert into public.outbox (
    workspace_id,
    topic,
    order_id,
    payload,
    dedupe_key
  )
  values
    (
      p_workspace_id,
      'telegram.edit',
      p_order_id,
      jsonb_build_object(
        'order_id', p_order_id,
        'event_id', v_event_id,
        'fields', to_jsonb(v_changed_fields)
      ),
      'tg:edit:address:' || p_order_id::text || ':' || v_event_id::text
    ),
    (
      p_workspace_id,
      'crm.update',
      p_order_id,
      jsonb_build_object(
        'order_id', p_order_id,
        'event_id', v_event_id,
        'fields', to_jsonb(v_changed_fields)
      ),
      'crm:upd:address:' || p_order_id::text || ':' || v_event_id::text
    )
  on conflict (dedupe_key) do nothing;

  return query select true, v_changed_fields, v_new_updated_at;
end;
$$;

revoke all on function public.update_order_address(
  uuid, uuid, text, text, text, text, timestamptz, text
) from public, anon, authenticated;

grant execute on function public.update_order_address(
  uuid, uuid, text, text, text, text, timestamptz, text
) to service_role;

insert into public.schema_migrations (version, name)
values (21, '0021_m27_order_address')
on conflict (version) do nothing;
