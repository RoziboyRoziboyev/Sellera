-- M35: 0008 dagi ikki funksiya faqat "public" dan yopilgan edi. Supabase yangi funksiyaga
-- anon/authenticated huquqini alohida beradi, shuning uchun ular ommaviy kalit bilan ochiq qolgan.
revoke all on function public.outbox_status_summary() from public, anon, authenticated;
grant execute on function public.outbox_status_summary() to service_role;

revoke all on function public.outbox_requeue_dead(bigint[], text, timestamptz, boolean, boolean)
  from public, anon, authenticated;
grant execute on function public.outbox_requeue_dead(bigint[], text, timestamptz, boolean, boolean)
  to service_role;

insert into public.schema_migrations (version, name)
values (29, '0029_m35_function_grants.sql')
on conflict (version) do nothing;
