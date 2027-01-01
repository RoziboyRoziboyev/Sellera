-- M51: faqat qaytarilgan pul hisobi. Provayderga so'rov va pul harakati yo'q.
set local lock_timeout = '3s';
alter table public.orders
  add column manual_refund_tiyin bigint not null default 0 check (manual_refund_tiyin >= 0),
  add column manual_refund_revision integer not null default 0;

create function public.record_manual_refund(
  p_workspace uuid, p_order uuid, p_actor uuid, p_revision integer, p_total bigint
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  v public.orders%rowtype;
begin
  perform 1 from public.workspace_members
  where workspace_id = p_workspace and user_id = p_actor and role = 'owner'
  for share;
  if not found then return false; end if;

  select * into v from public.orders
  where workspace_id = p_workspace and id = p_order for update;
  if not found or v.fulfillment_status not in ('cancelled','returned')
    or v.payment_status not in ('paid','partially_paid')
    or v.manual_refund_revision is distinct from p_revision
    or p_total is null or p_total < 0 or p_total > v.paid_tiyin
    or p_total = v.manual_refund_tiyin or p_total % 100 <> 0
  then return false; end if;

  update public.orders
  set manual_refund_tiyin = p_total, manual_refund_revision = p_revision + 1,
      updated_at = now()
  where workspace_id = p_workspace and id = p_order;

  insert into public.order_events(workspace_id,order_id,type,from_value,to_value,actor,data)
  values(p_workspace,p_order,'manual_refund',v.manual_refund_tiyin::text,p_total::text,
    'user:' || p_actor::text,jsonb_build_object('revision',p_revision + 1));
  if v.telegram_message_id is not null then
    insert into public.outbox(workspace_id,topic,order_id,payload,dedupe_key)
    values(p_workspace,'telegram.edit',p_order,jsonb_build_object('order_id',p_order),
      'tg:refund:' || p_order::text || ':' || (p_revision+1)::text);
  end if;
  return true;
end;
$$;
revoke all on function public.record_manual_refund(uuid,uuid,uuid,integer,bigint) from public, anon, authenticated;
grant execute on function public.record_manual_refund(uuid,uuid,uuid,integer,bigint) to service_role;

insert into public.schema_migrations (version, name)
values (34, '0034_manual_refund_record') on conflict (version) do nothing;
