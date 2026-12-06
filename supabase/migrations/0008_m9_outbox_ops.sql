-- M9: Outbox holatini ko'rish va dead yozuvlarni qayta navbatga qo'yish (ops skriptlar uchun)

create or replace function public.outbox_status_summary()
returns table (
  topic text,
  status text,
  row_count bigint,
  oldest_pending_age_sec bigint
)
language sql
security definer
set search_path = public
as $$
  select
    o.topic,
    o.status,
    count(*)::bigint as row_count,
    case
      when o.status = 'pending' then
        greatest(0, extract(epoch from (now() - min(o.created_at)))::bigint)
      else null
    end as oldest_pending_age_sec
  from public.outbox o
  group by o.topic, o.status
  order by o.topic, o.status;
$$;

revoke all on function public.outbox_status_summary() from public;
grant execute on function public.outbox_status_summary() to service_role;

create or replace function public.outbox_requeue_dead(
  p_ids bigint[] default null,
  p_topic text default null,
  p_since timestamptz default null,
  p_include_crm boolean default false,
  p_apply boolean default false
)
returns table (
  id bigint,
  topic text,
  order_id uuid,
  attempts int,
  last_error text,
  created_at timestamptz,
  requeued boolean
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if (p_ids is null or cardinality(p_ids) = 0) and (p_topic is null or btrim(p_topic) = '') then
    raise exception 'outbox_requeue_dead: p_ids yoki p_topic majburiy';
  end if;

  if p_apply then
    return query
    with candidates as (
      select o.id
      from public.outbox o
      where o.status = 'dead'
        and (p_include_crm or o.topic not like 'crm.%')
        and (p_ids is null or cardinality(p_ids) = 0 or o.id = any(p_ids))
        and (p_topic is null or btrim(p_topic) = '' or o.topic = p_topic)
        and (p_since is null or o.created_at >= p_since)
      order by o.id
      for update skip locked
    ),
    updated as (
      update public.outbox u
      set
        status = 'pending',
        attempts = 0,
        next_attempt_at = now(),
        locked_until = null,
        last_error = null
      from candidates c
      where u.id = c.id
      returning u.id, u.topic, u.order_id, u.attempts, u.last_error, u.created_at, true as requeued
    )
    select * from updated order by updated.id;
  else
    return query
    select
      o.id,
      o.topic,
      o.order_id,
      o.attempts,
      o.last_error,
      o.created_at,
      false as requeued
    from public.outbox o
    where o.status = 'dead'
      and (p_include_crm or o.topic not like 'crm.%')
      and (p_ids is null or cardinality(p_ids) = 0 or o.id = any(p_ids))
      and (p_topic is null or btrim(p_topic) = '' or o.topic = p_topic)
      and (p_since is null or o.created_at >= p_since)
    order by o.id;
  end if;
end;
$$;

revoke all on function public.outbox_requeue_dead(bigint[], text, timestamptz, boolean, boolean) from public;
grant execute on function public.outbox_requeue_dead(bigint[], text, timestamptz, boolean, boolean) to service_role;
