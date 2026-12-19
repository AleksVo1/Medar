-- Synthetic stock and orders only. Run only in a disposable isolated DB.
set plpgsql.check_asserts=on;
update medar_payment_settings set mode='sandbox' where id=1;
insert into medar_store_settings(id,novaposhta,ukrposhta,pickup) values (1,true,true,true)
 on conflict(id) do update set novaposhta=true,ukrposhta=true,pickup=true;
insert into medar_prom_catalog_categories(id,name) values ('910000','QA Fixture');
insert into medar_products(id,sku,name,price_kop,published)
select 'prom-'||(910000+n),'qa-'||n,'QA '||n,1000,n<>7 from generate_series(1,60) g(n);
insert into medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,
 image_urls,characteristics,revision,stock_quantity_milli,purchase_cost_minor)
select (910000+n)::text,'prom-'||(910000+n),'910000',case when n=3 then 'kilogram' when n=4 then '100g' else 'piece' end,
 'fixture','[]','[]',3,case when n=5 then null when n in(3,4) then 2500 when n in(9,10) then 1000 else 2000 end,321
from generate_series(1,60) g(n);

do $$
declare who uuid:='10000000-1111-4111-8111-100000000001'; other uuid:='20000000-2222-4222-8222-200000000002';
 req uuid:='30000000-0000-4000-8000-000000000001'; another uuid:='30000000-0000-4000-8000-000000000002';
 a jsonb:='{"productId":"prom-910001","quantity":1,"variantIndex":0,"salesUnit":"piece","expectedUnitPriceMinor":1000}';
 b jsonb:='{"productId":"prom-910003","quantity":2,"variantIndex":0,"salesUnit":"kilogram","expectedUnitPriceMinor":1000}';
 c jsonb:='{"productId":"prom-910004","quantity":1,"variantIndex":0,"salesUnit":"100g","expectedUnitPriceMinor":1000}';
 fixture_cart jsonb:='[{"productId":"prom-910002","quantity":1,"variantIndex":0}]'; receipt jsonb; out jsonb; card text; j jsonb;
begin
 assert has_function_privilege('service_role','medar_cod_pos_create_v1(uuid,uuid,text,jsonb,integer)','execute');
 assert not has_function_privilege('authenticated','medar_cod_pos_create_v1(uuid,uuid,text,jsonb,integer)','execute');
 assert not has_function_privilege('anon','medar_cod_pos_items_v1(text)','execute');
 assert not has_function_privilege('authenticated','medar_cod_pos_list_v1(bigint)','execute');
 assert not has_table_privilege('service_role','medar_pos_receipts','SELECT');
 assert not has_table_privilege('authenticated','medar_pos_receipts','INSERT');
 assert medar_cod_pos_ready_v1() is true;
 out:=medar_cod_pos_items_v1(null);
 assert jsonb_array_length(out->'items')=50 and out->>'nextBefore'='prom-910051';
 out:=medar_cod_pos_items_v1(out->>'nextBefore');
 assert jsonb_array_length(out->'items')=9 and out->'nextBefore'='null'::jsonb;
 assert medar_cod_pos_items_v1('prom-910004')->'items'->0->'availableUnits'='null'::jsonb;

 -- Successful committed receipt; no stale edit can overwrite this stock.
 out:=medar_cod_pos_create_v1(req,who,'cash',jsonb_build_array(a,b,c),4000);
 assert out->>'created'='true',out::text;
 receipt:=out->'receipt';
 assert receipt->>'number'='POS-1' and receipt->>'paymentState'='manual_record' and receipt->>'totalMinor'='4000';
 assert receipt->'lines'->0->>'revision'='4';
 assert (select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910001')=1000;
 assert (select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910003')=500;
 assert (select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910004')=1500;
 assert (select revision from medar_prom_catalog_products where product_id='prom-910001')=4;
 begin
   perform medar_product_admin_save_v2('prom-910001',3,'QA','QA',1000,'910000','[]',true,2000,321);
   assert false,'stale inventory editor should fail';
 exception when sqlstate 'PT409' then null;
 end;
 assert (select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910001')=1000;
 assert not (receipt::text ~ 'staff_id|cost|request|phone');

 -- The second browser sees the same immutable receipt and exact replay never debits again.
 assert medar_cod_pos_list_v1(null)->'receipts'->0=receipt;
 update medar_products set price_kop=1100 where id='prom-910001';
 out:=medar_cod_pos_create_v1(req,who,'cash',jsonb_build_array(c,a,b),4000);
 assert out->>'created'='false' and out->'receipt'=receipt;
 assert medar_cod_pos_create_v1(req,other,'cash',jsonb_build_array(a,b,c),4000)->>'error'='conflict';
 assert medar_cod_pos_create_v1(req,who,'card',jsonb_build_array(a,b,c),4000)->>'error'='conflict';
 assert medar_cod_pos_create_v1(another,who,'cash',jsonb_build_array(a),1000)->>'error'='price_changed';
 assert (select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910001')=1000;
 update medar_products set price_kop=1000 where id='prom-910001';

 -- Malformed and partial item sets never write even when a previous item in the cart is valid.
 assert medar_cod_pos_create_v1(another,who,'card',jsonb_build_array(a,a),2000)->>'error'='invalid';
 assert medar_cod_pos_create_v1(another,who,'cash',jsonb_build_array(a||'{"sale":false}'),1000)->>'error'='invalid';
 assert medar_cod_pos_create_v1(another,who,'cash',jsonb_build_array(a,b),3000)->>'error'='stock_changed';
 assert medar_cod_pos_create_v1(another,who,'cash',jsonb_build_array(a||'{"productId":"prom-910007"}'),1000)->>'error'='unsupported_item';
 assert medar_cod_pos_create_v1(another,who,'cash',jsonb_build_array(a||'{"productId":"prom-910005"}'),1000)->>'error'='inventory_review';
 assert (select count(*) from medar_pos_receipts)=1;
 assert (select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910001')=1000;

 -- The 031 live draft is honored, and expired ambiguous commitment fails closed.
 out:=medar_cod_draft_reserve_v1(repeat('1',64),repeat('2',64),fixture_cart);
 assert out->>'created'='true',out::text;
 assert medar_cod_pos_create_v1(another,who,'cash',jsonb_build_array(a||'{"productId":"prom-910002","quantity":2}'),2000)->>'error'='stock_changed';
 insert into medar_card_tests(token_hash,items,lines,amount_kop,state) values(repeat('3',64),'[]','[]',1000,'paid')
 returning reference into card;
 insert into medar_catalog_card_holds(reference,product_id,quantity,expires_at) values(card,'prom-910006',1,now()-interval '1 minute');
 assert medar_cod_pos_create_v1(another,who,'cash',jsonb_build_array(a||'{"productId":"prom-910006"}'),1000)->>'error'='inventory_review';
 update medar_catalog_card_holds set expires_at='infinity' where reference=card;
 assert medar_cod_pos_items_v1('prom-910005')->'items'->0->>'availableUnits'='1';
 assert medar_cod_pos_create_v1(another,who,'card',jsonb_build_array(a||'{"productId":"prom-910006"}'),1000)->'receipt'->>'paymentMethod'='card';
 assert (select stock_quantity_milli from medar_prom_catalog_products where product_id='prom-910006')=1000;
 update medar_payment_settings set mode='off' where id=1;
 assert medar_cod_pos_ready_v1() is false;
 assert medar_cod_pos_create_v1('30000000-0000-4000-8000-000000000003',who,'cash',jsonb_build_array(a),1000)->>'error'='unavailable';
 assert medar_cod_pos_create_v1(req,who,'cash',jsonb_build_array(a,b,c),4000)->'receipt'=receipt;
 update medar_payment_settings set mode='sandbox' where id=1;
 raise notice 'POS gates, roles, DTO, two-device, quantity/unit/price, atomic success/failure, exact replay, payment mode, 031/036-compatible hold fixture PASS';
end $$;
