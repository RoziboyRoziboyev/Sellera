begin;
do $$
declare
 w uuid := gen_random_uuid(); p uuid := gen_random_uuid(); f uuid := gen_random_uuid();
 o uuid := gen_random_uuid(); u uuid := gen_random_uuid(); op uuid := gen_random_uuid();
 s text := substr(w::text,1,8); id1 uuid;
begin
 if has_function_privilege('anon','public.record_manual_refund(uuid,uuid,uuid,integer,bigint)','execute')
 or has_function_privilege('authenticated','public.record_manual_refund(uuid,uuid,uuid,integer,bigint)','execute') then
   raise exception 'public access';
 end if;
 insert into auth.users(id) values(u),(op);
 insert into public.workspaces(id,name,slug,plan) values(w,'M51','refund-'||s,'start');
 insert into public.workspace_members(workspace_id,user_id,role) values(w,u,'owner'),(w,op,'operator');
 insert into public.products(id,workspace_id,name) values(p,w,'M51');
 insert into public.funnels(id,workspace_id,product_id,slug,status,price_tiyin,delivery_fee_tiyin)
 values(f,w,p,'m51-'||s,'active',10000,0);
 insert into public.funnel_offers(id,workspace_id,funnel_id,title,quantity,price_tiyin)
 values(o,w,f,'1',1,10000);
 select order_id into id1 from public.create_lead_order(w,f,o,'m51-key-'||s,'m51tok'||s,'Test','998901114751');
 update public.orders set payment_status='partially_paid',paid_tiyin=5000 where id=id1;
 if public.record_manual_refund(w,id1,u,0,100) then raise exception 'open'; end if;
 update public.orders set fulfillment_status='returned',telegram_message_id=100 where id=id1;
 if public.record_manual_refund(w,id1,op,0,200) or public.record_manual_refund(gen_random_uuid(),id1,u,0,200)
 or public.record_manual_refund(w,id1,u,0,5100) or public.record_manual_refund(w,id1,u,0,-100)
 or public.record_manual_refund(w,id1,u,0,null) or public.record_manual_refund(w,id1,u,0,1)
 then raise exception 'invalid refund'; end if;
 if not public.record_manual_refund(w,id1,u,0,2000) then raise exception 'partial'; end if;
 if public.record_manual_refund(w,id1,u,0,5000) then raise exception 'stale'; end if;
 if not public.record_manual_refund(w,id1,u,1,5000) then raise exception 'full'; end if;
 if not public.record_manual_refund(w,id1,u,2,0) then raise exception 'correction'; end if;
 if (select count(*) from public.order_events where order_id=id1 and type='manual_refund') <> 3
 or (select count(*) from public.outbox where order_id=id1 and dedupe_key like 'tg:refund:%') <> 3
 or not exists(select 1 from public.orders where id=id1 and paid_tiyin=5000 and manual_refund_tiyin=0 and manual_refund_revision=3)
 then raise exception 'history or cash changed'; end if;
end $$;
rollback;
