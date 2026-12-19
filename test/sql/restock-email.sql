-- Synthetic verified flows only. No plaintext customer data/provider endpoint used.
set plpgsql.check_asserts=on;
insert into medar_prom_catalog_categories(id,name) values ('940000','QA Restock');
insert into medar_products(id,sku,name,price_kop,published)
select 'prom-'||(940000+n),'QA-RESTOCK-'||n,'QA Restock '||n,1000,n<>4 from generate_series(1,5) g(n);
insert into medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,image_urls,characteristics,stock_quantity_milli)
select (940000+n)::text,'prom-'||(940000+n),'940000','piece','fixture','[]','[]',
 case when n=2 then 1000 when n=3 then null else 0 end from generate_series(1,5) g(n);

do $$
declare profile text:=repeat('7a',32); other text:=repeat('7f',32); c text:=repeat('8a',32); e text:=repeat('8b',32);
 p text:=repeat('8c',32); v text:=repeat('8d',32); x text:=repeat('8e',32); envelope text:='1.fake.fixture.only';
 o jsonb; next jsonb; eid uuid; l uuid; new_lease uuid; id2 uuid; n int;
begin
 assert not has_table_privilege('service_role','medar_restock_subscriptions','SELECT');
 assert not has_function_privilege('anon','medar_restock_claim_v1(text)','execute');
 assert not has_function_privilege('authenticated','medar_restock_consume_v1(text,text,text)','execute');
 assert has_function_privilege('service_role','medar_restock_status_v1(text,text)','execute');
 assert medar_restock_status_v1('prom-940001',profile)='{"availability":"out_of_stock","ready":false}';
 assert medar_restock_intake_v1(profile,'prom-940001',c,e,p,envelope,v,x)='unavailable';
 assert medar_restock_claim_v1(profile) is null;
 assert medar_restock_heartbeat_v1(profile,true);
 assert medar_restock_status_v1('prom-940001',profile)='{"availability":"out_of_stock","ready":true}';
 assert medar_restock_status_v1('prom-940002',profile)->>'availability'='in_stock';
 assert medar_restock_status_v1('prom-940003',profile)->>'availability'='unknown';
 assert medar_restock_status_v1('prom-940004',profile)->>'availability'='unknown';
 assert medar_restock_status_v1('unknown',profile)->>'availability'='unknown';
 assert medar_restock_intake_v1(profile,'prom-940002',c,e,p,envelope,v,x)='stock_changed';
 assert medar_restock_intake_v1(profile,'prom-940003',c,e,p,envelope,v,x)='stock_changed';
 assert medar_restock_intake_v1(profile,'prom-940001',c,e,p,envelope,v,x)='accepted';
 assert medar_restock_intake_v1(profile,'prom-940001',c,e,p,envelope,repeat('9d',32),repeat('9e',32))='repeat';
 assert medar_restock_claim_v1(other) is null;
 assert not medar_restock_consume_v1(profile,'verify',x);
 assert not medar_restock_consume_v1(profile,'cancel',v);

 o:=medar_restock_claim_v1(profile);
 assert o->>'kind'='verify' and o->>'sku'='prom-940001' and o->>'productName'='QA Restock 1',o::text;
 eid:=(o->>'eventId')::uuid;l:=(o->>'lease')::uuid;
 assert medar_restock_claim_v1(profile) is null;
 assert not medar_restock_finish_v1(eid,l,'provider_accepted',profile);
 assert medar_restock_may_send_v1(eid,l,profile);
 assert not medar_restock_may_send_v1(eid,l,profile);
 assert medar_restock_finish_v1(eid,l,'ambiguous',profile);
 assert not medar_restock_finish_v1(eid,l,'provider_accepted',profile);
 update medar_restock_outbox set next_at=clock_timestamp()-interval '1 second' where id=eid;
 next:=medar_restock_claim_v1(profile);
 assert next->>'eventId'=o->>'eventId' and next->>'firstAttemptMs'=o->>'firstAttemptMs' and next->>'lease'<>o->>'lease';
 new_lease:=(next->>'lease')::uuid;
 assert not medar_restock_may_send_v1(eid,l,profile);
 assert medar_restock_may_send_v1(eid,new_lease,profile);
 assert medar_restock_finish_v1(eid,new_lease,'provider_accepted',profile);
 assert medar_restock_consume_v1(profile,'verify',v);
 assert not medar_restock_consume_v1(profile,'verify',v);
 assert medar_restock_claim_v1(profile) is null;

 -- An in-cart finite reservation is not a stock return.
 update medar_prom_catalog_products set stock_quantity_milli=1000 where product_id='prom-940001';
 insert into medar_cart_drafts(token_hash,client_hash,items,created_at,expires_at)
 values(repeat('ac',32),repeat('ad',32),'[{"productId":"prom-940001","quantity":1,"variantIndex":0}]',clock_timestamp(),clock_timestamp()+interval '14 minutes');
 insert into medar_cart_draft_lines(token_hash,product_id,quantity) values(repeat('ac',32),'prom-940001',1);
 assert medar_restock_status_v1('prom-940001',profile)->>'availability'='out_of_stock';
 assert medar_restock_claim_v1(profile) is null;
 update medar_cart_drafts set state='released' where token_hash=repeat('ac',32);
 update medar_products set published=false where id='prom-940001';
 assert medar_restock_claim_v1(profile) is null;
 update medar_products set published=true where id='prom-940001';
 o:=medar_restock_claim_v1(profile);
 assert o->>'kind'='restock' and o->>'sku'='prom-940001',o::text;
 eid:=(o->>'eventId')::uuid;l:=(o->>'lease')::uuid;
 -- Stock changed after claim: no send attempt. One event is reused when positive again.
 update medar_prom_catalog_products set stock_quantity_milli=0 where product_id='prom-940001';
 assert not medar_restock_may_send_v1(eid,l,profile);
 assert medar_restock_finish_v1(eid,l,'release',profile);
 update medar_restock_outbox set next_at=clock_timestamp()-interval '1 second' where id=eid;
 assert medar_restock_claim_v1(profile) is null;
 update medar_prom_catalog_products set stock_quantity_milli=1000 where product_id='prom-940001';
 next:=medar_restock_claim_v1(profile);
 assert next->>'eventId'=o->>'eventId',next::text;
 l:=(next->>'lease')::uuid;
 assert medar_restock_may_send_v1(eid,l,profile);
 assert medar_restock_finish_v1(eid,l,'provider_accepted',profile);
 assert (select r.state='notified' and r.envelope is null and r.verify_hash is null from medar_restock_subscriptions r where r.pair_key=p);
 assert medar_restock_claim_v1(profile) is null;
 assert (select count(*) from medar_restock_outbox where kind='restock')=1;

 -- Public repeat limits apply before enqueue, retained opt-outs still work after stop.
 assert medar_restock_intake_v1(profile,'prom-940005',c,e,repeat('aa',32),envelope,repeat('ab',32),repeat('ae',32))='accepted';
 assert medar_restock_intake_v1(profile,'prom-940005',c,e,repeat('af',32),envelope,repeat('bb',32),repeat('be',32))='rate_limited';
 o:=medar_restock_claim_v1(profile);assert o->>'kind'='verify';
 eid:=(o->>'eventId')::uuid;l:=(o->>'lease')::uuid;
 assert medar_restock_heartbeat_v1(profile,false);
 assert not medar_restock_may_send_v1(eid,l,profile);
 assert medar_restock_consume_v1(null,'cancel',repeat('ae',32));
 assert not medar_restock_consume_v1(null,'cancel',repeat('ae',32));
 assert not medar_restock_finish_v1(eid,l,'provider_accepted',profile);
 assert (select r.envelope is null and r.cancel_hash is null and r.state='cancelled' from medar_restock_subscriptions r where r.pair_key=repeat('aa',32));
 assert medar_restock_cleanup_v1() is true;
 assert medar_restock_consume_v1(null,'cancel',x);
 assert medar_restock_claim_v1(profile) is null;
 assert (select count(*) from medar_restock_subscriptions)=2;
 raise notice 'restock checks: exact zero + confirmed positive, same-lease CAS, forced retry identity, no double outbox, source/stock race, limits, revocation, paused cleanup PASS';
end $$;
