-- M35: public sxemadagi hech bir funksiya, jadval va sequence anon/authenticated ga ochiq emas.
-- ci-prelude.sql Supabase standart huquqlarini takrorlaydi, shuning uchun "revoke" unutilsa shu yerda yiqiladi.
\set ON_ERROR_STOP on
begin;
do $$
declare
  v_open text;
begin
  -- Tekshiruvning o'zi ishlayotganini isbotlash: huquqi yopilmagan funksiya ochiq ko'rinishi kerak
  execute 'create function public.m35_probe() returns int language sql as ''select 1''';
  if not has_function_privilege('anon', 'public.m35_probe()', 'EXECUTE') then
    raise exception 'SMOKE_M35_FAIL: standart huquqlar taqlid qilinmayapti (ci-prelude.sql)';
  end if;
  execute 'drop function public.m35_probe()';

  select string_agg(p.oid::regprocedure::text, ', ') into v_open
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and (has_function_privilege('anon', p.oid, 'EXECUTE')
         or has_function_privilege('authenticated', p.oid, 'EXECUTE'));
  if v_open is not null then
    raise exception 'SMOKE_M35_FAIL: ochiq funksiyalar: %', v_open;
  end if;

  select string_agg(c.oid::regclass::text, ', ') into v_open
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
    and case
      when c.relkind = 'S' then
        has_sequence_privilege('anon', c.oid, 'USAGE, SELECT, UPDATE')
        or has_sequence_privilege('authenticated', c.oid, 'USAGE, SELECT, UPDATE')
      when c.relkind in ('r', 'p', 'v', 'm') then
        has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
        or has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
      else false
    end;
  if v_open is not null then
    raise exception 'SMOKE_M35_FAIL: ochiq jadval yoki sequence: %', v_open;
  end if;

  if not has_function_privilege('service_role', 'public.outbox_status_summary()', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.outbox_requeue_dead(bigint[],text,timestamptz,boolean,boolean)', 'EXECUTE') then
    raise exception 'SMOKE_M35_FAIL: service_role huquqi yo''qolgan';
  end if;
  raise notice 'smoke_m35 OK';
end $$;
rollback;
