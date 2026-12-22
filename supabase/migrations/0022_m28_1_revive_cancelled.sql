-- M28.1: operator bekor qilgan buyurtmani xaridor o'zi rasmiylashtirsa (COD) yoki to'lasa,
-- u `placed/paid + cancelled` bo'lib qotib qolardi: tasdiqlab ham, jo'natib ham bo'lmasdi.
-- Endi shu tranzaksiyaning o'zida fulfillment `cancelled -> new` ga qaytadi va guruhga xabar boradi.
-- Trigger tanlangan: place_cod_order va apply_payment_callback (ikkala yo'l) o'zgarmaydi.

create or replace function public.revive_cancelled_order_before()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.fulfillment_status := 'new';
  new.cancel_reason := null;
  return new;
end;
$$;

create or replace function public.revive_cancelled_order_after()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_suffix text;
begin
  insert into public.order_events (workspace_id, order_id, type, from_value, to_value, actor, data)
  values (
    new.workspace_id, new.id, 'fulfillment', 'cancelled', 'new', 'system',
    jsonb_build_object('reason', 'customer_returned', 'previous_cancel_reason', old.cancel_reason)
  )
  returning ':old:' || id::text into v_suffix;

  -- Operator keyin yana tasdiqlasa yoki bekor qilsa, karta yangilanishi uchun eski kalitlarni bo'shatamiz.
  update public.outbox o
  set dedupe_key = o.dedupe_key || v_suffix
  where o.order_id = new.id
    and o.dedupe_key in (
      'tg:edit:cancelled:' || new.id::text,
      'crm:upd:cancelled:' || new.id::text,
      'tg:edit:confirmed:' || new.id::text,
      'crm:upd:confirmed:' || new.id::text
    );

  insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
  values
    (
      new.workspace_id, 'telegram.edit', new.id,
      jsonb_build_object('order_id', new.id, 'fulfillment_status', 'new'),
      'tg:edit:revived:' || new.id::text || v_suffix
    ),
    (
      new.workspace_id, 'telegram.reply', new.id,
      jsonb_build_object(
        'order_id', new.id,
        'kind', 'revived',
        'text', E'🔄 Bekor qilingan edi — xaridor saytda o''zi qayta rasmiylashtirdi. Buyurtma yana ochildi, tasdiqlang.'
      ),
      'tg:reply:revived:' || new.id::text || v_suffix
    ),
    (
      new.workspace_id, 'crm.update', new.id,
      jsonb_build_object('order_id', new.id, 'fulfillment_status', 'new'),
      'crm:upd:revived:' || new.id::text || v_suffix
    )
  on conflict (dedupe_key) do nothing;

  return null;
end;
$$;

revoke all on function public.revive_cancelled_order_before() from public, anon, authenticated;
revoke all on function public.revive_cancelled_order_after() from public, anon, authenticated;

drop trigger if exists orders_revive_cancelled_before on public.orders;
create trigger orders_revive_cancelled_before
  before update on public.orders
  for each row
  when (
    old.fulfillment_status = 'cancelled'
    and new.fulfillment_status = 'cancelled'
    and (
      (old.stage <> 'placed' and new.stage = 'placed')
      or (old.payment_status = 'unpaid' and new.payment_status in ('paid', 'partially_paid'))
    )
  )
  execute function public.revive_cancelled_order_before();

drop trigger if exists orders_revive_cancelled_after on public.orders;
create trigger orders_revive_cancelled_after
  after update on public.orders
  for each row
  when (old.fulfillment_status = 'cancelled' and new.fulfillment_status = 'new')
  execute function public.revive_cancelled_order_after();

insert into public.schema_migrations (version, name)
values (22, '0022_m28_1_revive_cancelled')
on conflict (version) do nothing;
