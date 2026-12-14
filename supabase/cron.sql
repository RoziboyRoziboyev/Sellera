-- Sellera pg_cron va pg_net vazifalari.
-- Supabase SQL Editor da bir marta ishga tushiring (qayta ishga tushirish xavfsiz).
--
-- 1) Avval Vault ga sayt URL va CRON_SECRET ni kiriting (qiymatlarni almashtiring):
--    select vault.create_secret('https://sellera.uz', 'sellera_site_url');
--    select vault.create_secret('<CRON_SECRET>', 'sellera_cron_secret');
--
-- 2) Kerakli kengaytmalarni yoqing:
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 3) Eski vazifalarni tozalab qayta rejalashtirish (idempotent)
select cron.unschedule('sellera-outbox')
where exists (select 1 from cron.job where jobname = 'sellera-outbox');

select cron.unschedule('sellera-abandon')
where exists (select 1 from cron.job where jobname = 'sellera-abandon');

select cron.unschedule('sellera-rate-limits-cleanup')
where exists (select 1 from cron.job where jobname = 'sellera-rate-limits-cleanup');

select cron.unschedule('sellera-telegram-updates-cleanup')
where exists (select 1 from cron.job where jobname = 'sellera-telegram-updates-cleanup');

select cron.unschedule('sellera-payment-poll')
where exists (select 1 from cron.job where jobname = 'sellera-payment-poll');

select cron.unschedule('sellera-ops-alerts')
where exists (select 1 from cron.job where jobname = 'sellera-ops-alerts');

-- Har daqiqada outbox worker ni chaqirish (Vercel /api/cron/outbox, 50s ishlaydi)
select cron.schedule(
  'sellera-outbox',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_site_url') || '/api/cron/outbox',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Har 5 daqiqada asoschining ops guruhiga muammo ogohlantirishlarini navbatga qo'yish (/api/cron/ops-alerts)
select cron.schedule(
  'sellera-ops-alerts',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_site_url') || '/api/cron/ops-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Har daqiqada eskirgan buyurtmalarni abandoned qilish (/api/cron/abandon)
select cron.schedule(
  'sellera-abandon',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_site_url') || '/api/cron/abandon',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Har 5 daqiqada asoschining ops guruhiga muammo ogohlantirishlarini navbatga qo'yish (/api/cron/ops-alerts)
select cron.schedule(
  'sellera-ops-alerts',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_site_url') || '/api/cron/ops-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Har soatda eskirgan rate_limits qatorlarini tozalash
select cron.schedule(
  'sellera-rate-limits-cleanup',
  '0 * * * *',
  $$select public.rate_limits_cleanup();$$
);

-- Kuniga bir marta (03:15 UTC) 7 kundan eski telegram_updates ni tozalash
select cron.schedule(
  'sellera-telegram-updates-cleanup',
  '15 3 * * *',
  $$select public.telegram_updates_cleanup();$$
);

-- Har 5 daqiqada kutilayotgan Atmos to'lovlarini tekshirish (24h dan eskilarini expired qilish)
select cron.schedule(
  'sellera-payment-poll',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_site_url') || '/api/cron/payment-poll',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- Har 5 daqiqada asoschining ops guruhiga muammo ogohlantirishlarini navbatga qo'yish (/api/cron/ops-alerts)
select cron.schedule(
  'sellera-ops-alerts',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_site_url') || '/api/cron/ops-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'sellera_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);
