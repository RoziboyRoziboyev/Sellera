-- Zaxira tiklangandan keyin DARHOL ishga tushiriladi (RUNBOOK 9-bo'lim, DB Restore Drill).
-- Sabab: Supabase public sxemadagi har yangi obyektga anon/authenticated huquqini o'zi beradi,
-- pg_dump esa bu huquqlarning olib tashlanganini saqlamaydi. Busiz tiklangan baza ochiq qoladi.
-- service_role huquqlariga tegmaydi. Qayta ishga tushirish xavfsiz.
begin;
revoke all on all tables in schema public from public, anon, authenticated;
revoke all on all sequences in schema public from public, anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
commit;
