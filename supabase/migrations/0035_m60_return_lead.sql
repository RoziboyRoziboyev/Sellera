-- M60: telefon limiti (3/soat) to'lgan xaridor faqat BORIDAGI buyurtmasiga qaytadi.
-- Shart (30 daqiqa, tugallanmagan) faqat create_lead_order ichida, uning qulfi ostida tekshiriladi:
-- orada buyurtma yakunlansa yoki muddat tugasa yangi buyurtma ochiladi, biz uni shu tranzaksiyada bekor qilamiz.
-- Yangi funksiya xolos: eski kod bu migratsiya bilan o'zgarishsiz ishlaydi.

create or replace function public.return_lead_order(
  p_workspace_id uuid,
  p_funnel_id uuid,
  p_offer_id uuid,
  p_idempotency_key text,
  p_public_token text,
  p_customer_name text,
  p_customer_phone text,
  p_utm_source text default null,
  p_utm_medium text default null,
  p_utm_campaign text default null,
  p_utm_content text default null,
  p_utm_term text default null,
  p_fb_campaign_id text default null,
  p_fb_adset_id text default null,
  p_fb_ad_id text default null,
  p_fbclid text default null,
  p_fbc text default null,
  p_fbp text default null,
  p_client_ip inet default null,
  p_user_agent text default null,
  p_landing_url text default null
)
returns table (
  order_id uuid,
  public_token text,
  "number" bigint,
  is_new boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row record;
begin
  select * into v_row
  from public.create_lead_order(
    p_workspace_id => p_workspace_id,
    p_funnel_id => p_funnel_id,
    p_offer_id => p_offer_id,
    p_idempotency_key => p_idempotency_key,
    p_public_token => p_public_token,
    p_customer_name => p_customer_name,
    p_customer_phone => p_customer_phone,
    p_utm_source => p_utm_source,
    p_utm_medium => p_utm_medium,
    p_utm_campaign => p_utm_campaign,
    p_utm_content => p_utm_content,
    p_utm_term => p_utm_term,
    p_fb_campaign_id => p_fb_campaign_id,
    p_fb_adset_id => p_fb_adset_id,
    p_fb_ad_id => p_fb_ad_id,
    p_fbclid => p_fbclid,
    p_fbc => p_fbc,
    p_fbp => p_fbp,
    p_client_ip => p_client_ip,
    p_user_agent => p_user_agent,
    p_landing_url => p_landing_url
  );
  if v_row.is_new then
    raise exception 'PHONE_LIMIT' using errcode = 'P0001';
  end if;
  return query select v_row.order_id, v_row.public_token, v_row.number, false;
end;
$$;

revoke all on function public.return_lead_order(
  uuid, uuid, uuid, text, text, text, text,
  text, text, text, text, text,
  text, text, text, text, text, text,
  inet, text, text
) from public, anon, authenticated;
grant execute on function public.return_lead_order(
  uuid, uuid, uuid, text, text, text, text,
  text, text, text, text, text,
  text, text, text, text, text, text,
  inet, text, text
) to service_role;

insert into public.schema_migrations (version, name)
values (35, '0035_m60_return_lead')
on conflict (version) do nothing;
