-- Synthetic QA DB only; no gateway or public-facing mutation.
set plpgsql.check_asserts=on;
update medar_payment_settings set mode='sandbox' where id=1;
insert into medar_store_settings(id,novaposhta,ukrposhta,pickup) values (1,true,true,true)
 on conflict(id) do update set novaposhta=true,ukrposhta=true,pickup=true;
insert into medar_prom_catalog_categories(id,name) values ('920000','QA Gift Fixture');
insert into medar_products(id,sku,name,price_kop,published)
select 'prom-'||(920000+n),'QA-SKU-'||n,'QA Gift '||n,1000,n<>7 from generate_series(1,55) g(n);
insert into medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,
 image_urls,characteristics,revision,stock_quantity_milli,purchase_cost_minor)
select (920000+n)::text,'prom-'||(920000+n),'920000',case when n=3 then 'kilogram' when n=4 then '100g' else 'piece' end,
 'fixture','[]','[]',3,case when n=5 then null when n=3 then 2500 when n=4 then 5000 when n=6 then 0 else 7000 end,321
from generate_series(1,55) g(n);

do $$
declare owner uuid:='10000000-1111-4111-8111-100000000001'; other uuid:='20000000-2222-4222-8222-200000000002';
 r1 uuid:='30000000-0000-4000-8000-000000000001'; r2 uuid:='30000000-0000-4000-8000-000000000002';
 r3 uuid:='30000000-0000-4000-8000-000000000003'; r4 uuid:='30000000-0000-4000-8000-000000000004';
 r5 uuid:='30000000-0000-4000-8000-000000000005'; r6 uuid:='30000000-0000-4000-8000-000000000006';
 a jsonb:='{"productId":"prom-920001","quantity":2,"salesUnit":"piece"}';
 b jsonb:='{"productId":"prom-920003","quantity":2,"salesUnit":"kilogram"}';
 c jsonb:='{"productId":"prom-920004","quantity":1,"salesUnit":"100g"}';
 unknown jsonb:='{"productId":"prom-920005","quantity":1,"salesUnit":"piece"}';
 zero jsonb:='{"productId":"prom-920006","quantity":1,"salesUnit":"piece"}';
 unpub jsonb:='{"productId":"prom-920007","quantity":1,"salesUnit":"piece"}';
 receipt jsonb; out jsonb; recipe_id uuid; unknown_id uuid; zero_id uuid; n text; card text; pid uuid;
before_save jsonb; after_save jsonb;
begin
 assert not has_function_privilege('anon','medar_cod_gift_draft_list_v1(bigint)','execute');
 assert not has_function_privilege('authenticated','medar_cod_gift_draft_save_v1(uuid,uuid,text,uuid,integer,text,jsonb)','execute');
 assert not has_function_privilege('authenticated','medar_gift_component_availability_v1(text,text,timestamptz)','execute');
 assert has_function_privilege('service_role','medar_cod_gift_draft_skus_v1(text,text)','execute');
 assert not has_table_privilege('service_role','medar_gift_drafts','SELECT');
 assert not has_table_privilege('service_role','medar_gift_draft_commands','INSERT');
 assert medar_cod_gift_draft_ready_v1();
 out:=medar_cod_gift_draft_skus_v1(null,'qa gift');
 assert jsonb_array_length(out->'items')=50 and out->>'nextBefore'='prom-920051';
 out:=medar_cod_gift_draft_skus_v1(out->>'nextBefore','qa gift');
 assert jsonb_array_length(out->'items')=4 and out->'nextBefore'='null';
 assert medar_cod_gift_draft_skus_v1(null,'gift 55')->'items'->0->>'productId'='prom-920055';
 assert medar_cod_gift_draft_skus_v1(null,'sku-55')->'items'->0->>'productId'='prom-920055';
 assert medar_cod_gift_draft_skus_v1(null,'prom-920055')->'items'->0->>'productId'='prom-920055';
 assert medar_cod_gift_draft_skus_v1(null,'g')->'items'='[]'::jsonb;

 select jsonb_agg(to_jsonb(s) order by s.product_id) into before_save from medar_prom_catalog_products s;
 out:=medar_cod_gift_draft_save_v1(r1,owner,repeat('1',64),null,null,'Fixture draft',jsonb_build_array(c,a,b));
 assert out->>'created'='true' and out->>'revision'='1',out::text; recipe_id:=(out->>'id')::uuid;
 out:=medar_cod_gift_draft_get_v1(recipe_id)->'recipe';
 assert out->>'capacity'='1';
 assert out->'components'->0->>'productId'='prom-920001' and out->'components'->0->>'availableUnits'='7';
 assert out->'components'->1->>'salesUnit'='kilogram' and out->'components'->1->>'availableUnits'='2';
 assert out->'components'->2->>'salesUnit'='100g';
 assert not(out::text~'cost|updated_by|staff_id|intent');
 assert medar_cod_gift_draft_save_v1(r1,owner,repeat('1',64),null,null,'Fixture draft',jsonb_build_array(a,b,c))->>'created'='false';
 assert medar_cod_gift_draft_save_v1(r1,other,repeat('1',64),null,null,'Fixture draft',jsonb_build_array(a,b,c))->>'error'='conflict';
 assert medar_cod_gift_draft_save_v1(r1,owner,repeat('2',64),null,null,'Changed name',jsonb_build_array(a,b,c))->>'error'='conflict';
 assert medar_cod_gift_draft_save_v1(r2,owner,repeat('2',64),recipe_id,2,'Stale draft',jsonb_build_array(a,b,c))->>'error'='conflict';
 assert medar_cod_gift_draft_save_v1(r2,owner,repeat('2',64),null,null,'Invalid draft',jsonb_build_array(a,a))->>'error'='invalid';
 assert medar_cod_gift_draft_save_v1(r2,owner,repeat('2',64),null,null,'Invalid draft',jsonb_build_array(a||'{"salesUnit":"kg"}'))->>'error'='invalid';
 assert medar_cod_gift_draft_save_v1(r2,owner,repeat('2',64),null,null,'Invalid draft',jsonb_build_array(a||'{"salesUnit":"100g"}'))->>'error'='unsupported_item';
 assert medar_cod_gift_draft_save_v1(r2,owner,repeat('2',64),null,null,'Invalid draft',jsonb_build_array(unpub))->>'error'='unsupported_item';
 assert not exists(select from medar_gift_draft_commands where request_id=r2);

 out:=medar_cod_gift_draft_save_v1(r2,owner,repeat('2',64),null,null,'Unknown draft',jsonb_build_array(a,unknown));
 unknown_id:=(out->>'id')::uuid;
 assert medar_cod_gift_draft_get_v1(unknown_id)->'recipe'->'capacity'='null';
 out:=medar_cod_gift_draft_save_v1(r3,owner,repeat('3',64),null,null,'Zero draft',jsonb_build_array(a,unknown,zero));
 zero_id:=(out->>'id')::uuid;
 assert medar_cod_gift_draft_get_v1(zero_id)->'recipe'->'capacity'='0';

 select jsonb_agg(to_jsonb(s) order by s.product_id) into after_save from medar_prom_catalog_products s;
 assert after_save=before_save and not exists(select from medar_cart_draft_lines where product_id like 'prom-920%')
  and not exists(select from medar_catalog_test_holds where product_id like 'prom-920%');

 -- External, same fixture placement: valid live checkout draft changes available recipe count.
 out:=medar_cod_draft_reserve_v1(repeat('a',64),repeat('b',64),'[{"productId":"prom-920003","quantity":1,"variantIndex":0}]');
 assert out->>'created'='true',out::text;
 assert medar_cod_gift_draft_get_v1(recipe_id)->'recipe'->'capacity'='0';
 perform medar_cod_draft_release_v1(repeat('a',64));
 -- Verify shared pickup-issued and card committed reservations, including 036-compatible infinity.
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor,state)
  values(repeat('5',64),repeat('6',64),'Synthetic fixture','+380500000000',1000,0,'issued') returning id into pid;
 insert into medar_pickup_lines(order_id,product_id,name,quantity,unit_price_minor,sales_unit)
  values(pid,'prom-920003','Fixture item',1,1000,'kilogram');
 assert medar_cod_gift_draft_get_v1(recipe_id)->'recipe'->'capacity'='0';
 insert into medar_card_tests(token_hash,items,lines,amount_kop,state) values(repeat('7',64),'[]','[]',1000,'paid')
 returning reference into card;
 insert into medar_catalog_card_holds(reference,product_id,quantity,expires_at) values(card,'prom-920001',5,now()-interval '1 minute');
 assert medar_gift_component_availability_v1('prom-920001','piece',clock_timestamp()) is null,'finite expired payment must be untrusted';
 update medar_catalog_card_holds set expires_at='infinity' where reference=card;
 assert medar_gift_component_availability_v1('prom-920001','piece',clock_timestamp())=2,'infinity must contribute';

 -- Historical ingredient is kept as an exact unchanged ID/unit/qty or removed; no false substitute.
 update medar_prom_catalog_products set stock_quantity_milli=null,purchase_cost_minor=null where product_id='prom-920003';
 update medar_prom_catalog_products set sales_unit='piece' where product_id='prom-920003';
 out:=medar_cod_gift_draft_get_v1(recipe_id)->'recipe';
 assert out->'components'->1->>'name'='QA Gift 3' and out->'components'->1->>'salesUnit'='kilogram'
    and out->'components'->1->'availableUnits'='null' and out->'capacity'='null',out::text;
 assert medar_cod_gift_draft_save_v1(r4,owner,repeat('4',64),recipe_id,1,'Changed stale',jsonb_build_array(a,b||'{"quantity":1}',c))->>'error'='unsupported_item';
 assert medar_cod_gift_draft_save_v1(r4,owner,repeat('4',64),recipe_id,1,'Kept exact',jsonb_build_array(a,b,c))->>'revision'='2';
 assert medar_cod_gift_draft_save_v1(r5,owner,repeat('5',64),recipe_id,2,'Explicit removal',jsonb_build_array(a,c))->>'revision'='3';
 assert medar_cod_gift_draft_save_v1(r6,owner,repeat('6',64),recipe_id,2,'Stale update',jsonb_build_array(a,c))->>'error'='conflict';
 assert medar_cod_gift_draft_get_v1(recipe_id)->'recipe'->'capacity'='1';
 assert medar_cod_gift_draft_save_v1(r4,owner,repeat('4',64),recipe_id,1,'Kept exact',jsonb_build_array(a,b,c))->>'revision'='2';
 assert not exists(select from medar_products where id=recipe_id::text);
 -- Recipes and catalogue are separate; capped deterministic paging.
 insert into medar_gift_drafts(name,components,updated_by)
  select 'Synthetic page '||i,medar_cod_gift_draft_get_v1(zero_id)->'recipe'->'components',owner from generate_series(1,26) g(i);
 out:=medar_cod_gift_draft_list_v1(null);
 assert jsonb_array_length(out->'recipes')=25 and out->>'nextBefore' is not null;
 out:=medar_cod_gift_draft_list_v1((out->>'nextBefore')::bigint);
 assert jsonb_array_length(out->'recipes')=4 and out->'nextBefore'='null';
 raise notice 'gift checks: grants, capacity infinity/unknown/zero, exact units, draft CAS, replay, no inventory writes, SKU filtering and pagination pass';
end $$;
