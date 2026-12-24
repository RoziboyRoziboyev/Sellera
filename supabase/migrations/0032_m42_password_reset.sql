-- M42: do'kon egasi parolini Telegram bot orqali o'zi tiklaydi.
-- Bot kodni faqat ro'yxatdan o'tishda tasdiqlangan Telegram akkauntiga beradi.
-- Kod saytda, so'rov yuborilgan brauzerda kiritiladi: birovning havolasini bosib qo'yish akkauntni bermaydi.

create table if not exists public.password_reset_requests (
  id uuid primary key default gen_random_uuid(),
  browser_token_hash text not null unique,
  telegram_token_hash text not null unique,
  -- null: bunday egasi yo'q. Sayt buni aytmaydi, bot esa kod bermaydi.
  user_id uuid,
  workspace_id uuid references public.workspaces (id) on delete cascade,
  code_hash text,
  attempts int not null default 0,
  completed_at timestamptz,
  expires_at timestamptz not null default now() + interval '15 minutes',
  created_at timestamptz not null default now()
);

create index if not exists password_reset_requests_created_idx
  on public.password_reset_requests (created_at);

alter table public.password_reset_requests enable row level security;
revoke all on table public.password_reset_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.password_reset_requests to service_role;

create or replace function public.create_password_reset(
  p_browser_hash text,
  p_telegram_hash text,
  p_email text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.password_reset_requests (browser_token_hash, telegram_token_hash, user_id, workspace_id)
  select p_browser_hash, p_telegram_hash, owner.user_id, owner.workspace_id
  from (select 1) one
  left join lateral (
    select m.user_id, m.workspace_id
    from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.role = 'owner'
      and lower(m.email) = lower(btrim(p_email))
      and w.owner_telegram_id is not null
    limit 1
  ) owner on true;
end;
$$;
revoke all on function public.create_password_reset(text, text, text) from public, anon, authenticated;
grant execute on function public.create_password_reset(text, text, text) to service_role;

-- Bot: 'ok' bo'lsa kodni yuboradi. Kodning o'zi saqlanmaydi, xeshi so'rovga bog'langan.
create or replace function public.bind_password_reset(
  p_telegram_hash text,
  p_telegram_user_id bigint,
  p_code text,
  p_update_id bigint
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.password_reset_requests%rowtype;
begin
  insert into public.telegram_updates (update_id)
  values (p_update_id)
  on conflict (update_id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  select * into v_req
  from public.password_reset_requests r
  where r.telegram_token_hash = p_telegram_hash
  for update;

  if not found or v_req.expires_at <= now() or v_req.completed_at is not null then
    return 'expired';
  end if;

  if v_req.user_id is null or not exists (
    select 1
    from public.workspaces w
    join public.workspace_members m on m.workspace_id = w.id
    where w.id = v_req.workspace_id
      and w.owner_telegram_id = p_telegram_user_id
      and m.user_id = v_req.user_id
      and m.role = 'owner'
  ) then
    return 'not_owner';
  end if;

  if p_code !~ '^[0-9]{6}$' then
    raise exception 'INVALID_CODE' using errcode = '22023';
  end if;

  -- Urinishlar soni nollanmaydi: yangi kod olib cheksiz taxmin qilib bo'lmaydi
  update public.password_reset_requests r
  set code_hash = encode(sha256(convert_to(r.telegram_token_hash || ':' || p_code, 'UTF8')), 'hex')
  where r.id = v_req.id;
  return 'ok';
end;
$$;
revoke all on function public.bind_password_reset(text, bigint, text, bigint) from public, anon, authenticated;
grant execute on function public.bind_password_reset(text, bigint, text, bigint) to service_role;

-- Sayt: kod to'g'ri bo'lsa so'rov bir marta ishlatiladi va kimning paroli almashishi qaytadi.
create or replace function public.consume_password_reset(
  p_browser_hash text,
  p_code text
)
returns table (result text, user_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.password_reset_requests%rowtype;
begin
  select * into v_req
  from public.password_reset_requests r
  where r.browser_token_hash = p_browser_hash
  for update;

  if not found or v_req.expires_at <= now() or v_req.completed_at is not null then
    return query select 'expired'::text, null::uuid;
    return;
  end if;

  if v_req.attempts >= 5 then
    return query select 'locked'::text, null::uuid;
    return;
  end if;

  if v_req.code_hash is null
     or v_req.code_hash <> encode(sha256(convert_to(v_req.telegram_token_hash || ':' || coalesce(p_code, ''), 'UTF8')), 'hex') then
    update public.password_reset_requests r
    set attempts = r.attempts + 1
    where r.id = v_req.id;
    return query select 'wrong'::text, null::uuid;
    return;
  end if;

  -- Kod olingandan keyin egasi o'chirilgan bo'lishi mumkin
  if not exists (
    select 1 from public.workspace_members m
    where m.user_id = v_req.user_id
      and m.workspace_id = v_req.workspace_id
      and m.role = 'owner'
  ) then
    return query select 'expired'::text, null::uuid;
    return;
  end if;

  update public.password_reset_requests r
  set completed_at = now(), code_hash = null
  where r.id = v_req.id;

  insert into public.admin_audit_log (
    actor_email, action, entity_type, entity_id, workspace_id, before, after
  )
  values (
    'seller:reset', 'seller.password_reset', 'workspace', v_req.workspace_id, v_req.workspace_id,
    null, jsonb_build_object('via', 'telegram')
  );

  return query select 'ok'::text, v_req.user_id;
end;
$$;
revoke all on function public.consume_password_reset(text, text) from public, anon, authenticated;
grant execute on function public.consume_password_reset(text, text) to service_role;

-- Yangi cron kerak emas: soatlik rate_limits_cleanup (0028 ta'rifi + bitta qator)
create or replace function public.rate_limits_cleanup()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted bigint;
begin
  delete from public.rate_limits where expires_at < now();
  get diagnostics v_deleted = row_count;
  perform public.signup_requests_cleanup();
  delete from public.form_leads where created_at < now() - interval '30 days';
  delete from public.password_reset_requests where created_at < now() - interval '1 day';
  return v_deleted;
end;
$$;
revoke all on function public.rate_limits_cleanup() from public, anon, authenticated;
grant execute on function public.rate_limits_cleanup() to service_role;

insert into public.schema_migrations (version, name)
values (32, '0032_m42_password_reset')
on conflict (version) do nothing;
