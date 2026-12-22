-- M29 (PR-B): Umumiy CRM webhook integratsiyasi
-- 1) integrations.provider check'iga 'crm_webhook' qo'shiladi ('crm_5crm' qoladi)
-- 2) Eski pending crm.* outbox qatorlari 'done' qilinadi (last_error = 'crm_not_connected')
-- 3) enqueue_ops_alerts: outbox_dead qismiga `and ob.topic not like 'crm.%'` qo'shiladi (0018 dan aynan ko'chirish)

alter table public.integrations
  drop constraint if exists integrations_provider_check;

alter table public.integrations
  add constraint integrations_provider_check
  check (provider in ('atmos', 'meta_capi', 'crm_5crm', 'crm_webhook'));

update public.outbox
set status = 'done',
    done_at = now(),
    locked_until = null,
    last_error = 'crm_not_connected'
where topic in ('crm.upsert', 'crm.update')
  and status = 'pending';

create or replace function public.enqueue_ops_alerts(
  p_limit int default 20
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ops_chat_id bigint;
  v_limit int := greatest(coalesce(p_limit, 20), 1);
  v_since timestamptz := now() - interval '24 hours';
  v_total_candidates int := 0;
  v_inserted int := 0;
  v_remaining int := 0;
  v_first_ws_id uuid;
  v_ops_ws_id uuid;
  v_summary_epoch bigint;
  v_backup_max_hours int;
  v_drill_max_hours int;
  v_m21_applied_at timestamptz;
  v_db_warn_mb int;
  v_retention_stale_hours int;
  v_retention_last_run_at timestamptz;
  v_m22_applied_at timestamptz;
  v_ret_ref timestamptz;
  v_db_bytes bigint;
  v_tashkent_date text;
begin
  select ps.ops_chat_id, ps.retention_last_run_at
  into v_ops_chat_id, v_retention_last_run_at
  from public.platform_settings ps
  where ps.id = 1;

  if v_ops_chat_id is null then
    return 0;
  end if;

  create temporary table if not exists tmp_m15_ops_candidates (
    workspace_id uuid not null,
    order_id uuid,
    dedupe_key text not null,
    payload jsonb not null,
    sort_ts timestamptz not null
  ) on commit drop;

  truncate tmp_m15_ops_candidates;

  -- A) lost_lead: pilot_metrics bilan bir xil is_order_tg_lost ta'rifi
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    o.workspace_id,
    o.id,
    'ops:lost:' || o.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'lost_lead',
      'order_number', o.number,
      'shop_slug', w.slug
    ),
    o.created_at
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  left join public.outbox ob_new on ob_new.dedupe_key = 'tg:new:' || o.id::text
  where o.created_at >= v_since
    and public.is_order_tg_lost(o.telegram_message_id, o.created_at, ob_new.status)
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:lost:' || o.id::text
    );

  -- B) outbox_dead: ops_alert va crm.* dan tashqari dead yozuvlar
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    ob.workspace_id,
    ob.order_id,
    'ops:dead:' || ob.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'outbox_dead',
      'topic', ob.topic,
      'attempts', ob.attempts,
      'shop_slug', w.slug,
      'order_number', o.number
    ),
    ob.created_at
  from public.outbox ob
  join public.workspaces w on w.id = ob.workspace_id
  left join public.orders o on o.id = ob.order_id
  where ob.created_at >= v_since
    and ob.status = 'dead'
    and coalesce(ob.payload ->> 'kind', '') <> 'ops_alert'
    and ob.topic not like 'crm.%'
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:dead:' || ob.id::text
    );

  -- C) abandon_slow: lead guruhida kechikish > 240 s
  insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
  select
    o.workspace_id,
    o.id,
    'ops:abslow:' || o.id::text,
    jsonb_build_object(
      'kind', 'ops_alert',
      'alert', 'abandon_slow',
      'order_number', o.number,
      'shop_slug', w.slug,
      'delay_sec', round(extract(epoch from (ab.min_done_at - o.created_at)))::int
    ),
    o.created_at
  from public.orders o
  join public.workspaces w on w.id = o.workspace_id
  cross join lateral (
    select oe.from_value
    from public.order_events oe
    where oe.order_id = o.id
      and oe.type = 'stage'
      and oe.to_value = 'abandoned'
    order by oe.id asc
    limit 1
  ) first_ev
  cross join lateral (
    select min(ob_ab.done_at) as min_done_at
    from public.outbox ob_ab
    where ob_ab.order_id = o.id
      and ob_ab.topic = 'telegram.edit'
      and ob_ab.payload ->> 'stage' = 'abandoned'
  ) ab
  where o.created_at >= v_since
    and o.abandoned_at is not null
    and first_ev.from_value in ('lead_captured', 'checkout_opened')
    and ab.min_done_at is not null
    and extract(epoch from (ab.min_done_at - o.created_at)) > 240
    and not exists (
      select 1 from public.outbox ex where ex.dedupe_key = 'ops:abslow:' || o.id::text
    );

  -- D/E) backup_stale / drill_stale (M21) va F/G) db_size_high / retention_stale (M22)
  select w.id
  into v_ops_ws_id
  from public.workspaces w
  order by w.created_at asc, w.id asc
  limit 1;

  if v_ops_ws_id is not null then
    select l.backup_max_hours, l.drill_max_hours
    into v_backup_max_hours, v_drill_max_hours
    from public.m21_heartbeat_limits() l;

    select sm.applied_at
    into v_m21_applied_at
    from public.schema_migrations sm
    where sm.version = 17;

    v_m21_applied_at := coalesce(v_m21_applied_at, now());
    v_tashkent_date := to_char(now() at time zone 'Asia/Tashkent', 'YYYY-MM-DD');

    insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
    select
      v_ops_ws_id,
      null,
      'ops:' || j.alert_name || ':' || v_tashkent_date,
      jsonb_build_object(
        'kind', 'ops_alert',
        'alert', j.alert_name,
        'job', j.job,
        'last_success_at', h.last_success_at,
        'hours_since', greatest(floor(extract(epoch from (now() - coalesce(h.last_success_at, v_m21_applied_at))) / 3600)::int, 0)
      ),
      now()
    from (
      values
        ('db_backup', 'backup_stale', v_backup_max_hours),
        ('db_restore_drill', 'drill_stale', v_drill_max_hours)
    ) as j(job, alert_name, max_hours)
    left join public.ops_heartbeats h on h.job = j.job
    where coalesce(h.last_success_at, v_m21_applied_at) < now() - make_interval(hours => j.max_hours)
      and not exists (
        select 1 from public.outbox ex
        where ex.dedupe_key = 'ops:' || j.alert_name || ':' || v_tashkent_date
      );

    -- M22 chegaralari
    select l.db_warn_mb, l.retention_stale_hours
    into v_db_warn_mb, v_retention_stale_hours
    from public.m22_hygiene_limits() l;

    -- F) db_size_high: baza hajmi >= db_warn_mb (kuniga ko'pi bilan bitta)
    v_db_bytes := pg_database_size(current_database());
    if v_db_bytes >= (v_db_warn_mb::bigint * 1024 * 1024)
       and not exists (
         select 1 from public.outbox ex
         where ex.dedupe_key = 'ops:db_size_high:' || v_tashkent_date
       ) then
      insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
      values (
        v_ops_ws_id,
        null,
        'ops:db_size_high:' || v_tashkent_date,
        jsonb_build_object(
          'kind', 'ops_alert',
          'alert', 'db_size_high',
          'size_mb', round(v_db_bytes::numeric / (1024 * 1024))::int,
          'warn_mb', v_db_warn_mb
        ),
        now()
      );
    end if;

    -- G) retention_stale: tozalash > retention_stale_hours ishlamadi (kuniga ko'pi bilan bitta)
    select sm.applied_at
    into v_m22_applied_at
    from public.schema_migrations sm
    where sm.version = 18;

    v_ret_ref := coalesce(v_retention_last_run_at, v_m22_applied_at, now());
    if v_ret_ref < now() - make_interval(hours => v_retention_stale_hours)
       and not exists (
         select 1 from public.outbox ex
         where ex.dedupe_key = 'ops:retention_stale:' || v_tashkent_date
       ) then
      insert into tmp_m15_ops_candidates (workspace_id, order_id, dedupe_key, payload, sort_ts)
      values (
        v_ops_ws_id,
        null,
        'ops:retention_stale:' || v_tashkent_date,
        jsonb_build_object(
          'kind', 'ops_alert',
          'alert', 'retention_stale',
          'hours_since', greatest(floor(extract(epoch from (now() - v_ret_ref)) / 3600)::int, 0)
        ),
        now()
      );
    end if;
  end if;

  select count(*)::int into v_total_candidates from tmp_m15_ops_candidates;
  if v_total_candidates = 0 then
    return 0;
  end if;

  with picked as (
    select workspace_id, order_id, dedupe_key, payload
    from tmp_m15_ops_candidates
    order by sort_ts desc, dedupe_key asc
    limit v_limit
  ),
  ins as (
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    select workspace_id, 'telegram.send', order_id, payload, dedupe_key
    from picked
    on conflict (dedupe_key) do nothing
    returning 1
  )
  select count(*)::int into v_inserted from ins;

  v_remaining := v_total_candidates - v_limit;
  if v_remaining > 0 then
    select workspace_id into v_first_ws_id
    from tmp_m15_ops_candidates
    order by sort_ts desc
    limit 1;

    v_summary_epoch := floor(extract(epoch from now()) / 300)::bigint;
    insert into public.outbox (workspace_id, topic, order_id, payload, dedupe_key)
    values (
      v_first_ws_id,
      'telegram.send',
      null,
      jsonb_build_object(
        'kind', 'ops_alert',
        'alert', 'summary',
        'remaining', v_remaining
      ),
      'ops:summary:' || v_summary_epoch::text
    )
    on conflict (dedupe_key) do nothing;
  end if;

  return v_inserted;
end;
$$;

revoke all on function public.enqueue_ops_alerts(int) from public, anon, authenticated;
grant execute on function public.enqueue_ops_alerts(int) to service_role;

insert into public.schema_migrations (version, name)
values (23, '0023_m29_crm_webhook')
on conflict (version) do nothing;
