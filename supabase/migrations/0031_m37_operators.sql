-- M37: do'konning operator akkauntlari. Operator faqat buyurtmalar bilan ishlaydi (ruxsat ilovada:
-- src/lib/seller/require-seller.ts), tarifdagi soni bazada cheklanadi.

alter table public.workspace_members drop constraint if exists workspace_members_role_check;
alter table public.workspace_members add constraint workspace_members_role_check
  check (role in ('owner', 'admin', 'marketer', 'viewer', 'operator'));

-- Operatorlar soni tarifdagi max_operators dan oshmaydi. Tarif pasaysa eskilari qoladi.
create or replace function public.guard_members_operator_limit()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_max int;
  v_count int;
begin
  if new.role <> 'operator' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.role = 'operator' and old.workspace_id = new.workspace_id then
    return new;
  end if;

  -- Ikki parallel qo'shish bir-birini kutadi
  perform pg_advisory_xact_lock(
    hashtextextended(new.workspace_id::text || ':operator-limit', 0)
  );

  select pl.max_operators into v_max
  from public.workspaces w
  join public.plan_limits pl on pl.plan = w.plan
  where w.id = new.workspace_id;

  -- Tarifsiz (eski) do'kon cheklovsiz
  if v_max is null then
    return new;
  end if;

  select count(*)::int into v_count
  from public.workspace_members m
  where m.workspace_id = new.workspace_id
    and m.role = 'operator';

  if v_count >= v_max then
    raise exception 'PLAN_LIMIT_OPERATORS' using errcode = 'P0001', detail = v_max::text;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_members_operator_limit() from public, anon, authenticated;
grant execute on function public.guard_members_operator_limit() to service_role;

drop trigger if exists workspace_members_operator_limit on public.workspace_members;
create trigger workspace_members_operator_limit
  before insert or update on public.workspace_members
  for each row execute function public.guard_members_operator_limit();

insert into public.schema_migrations (version, name)
values (31, '0031_m37_operators')
on conflict (version) do nothing;
