-- Run only against a newly migrated isolated test database; all fixtures roll back.
begin;
set local plpgsql.check_asserts=on;
do $$
declare h text:=repeat('a',64); k text:=repeat('b',64); card text:=repeat('c',64);
 id uuid; ref text; x jsonb:='[{"productId":"prom-999112","quantity":2,"variantIndex":0}]'; y jsonb; v jsonb;
begin
 assert not has_function_privilege('anon','medar_repeat_quote_v1(text,text,jsonb)','execute');
 assert not has_function_privilege('authenticated','medar_repeat_quote_v1(text,text,jsonb)','execute');
 assert has_function_privilege('service_role','medar_repeat_quote_v1(text,text,jsonb)','execute');
 insert into medar_prom_catalog_categories(id,name) values('999112','fixture');
 insert into medar_products(id,sku,name,price_kop,published) values('prom-999112','REORDER','Поточна назва',52000,true);
 insert into medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,image_urls,characteristics,stock_quantity_milli,purchase_cost_minor)
 values('999112','prom-999112','999112','piece','шт','[]','[]',3000,30000);
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor,state)
 values(h,k,'НЕ ПОВЕРТАТИ','+380500000000',200,0,'cancelled') returning medar_pickup_orders.id into id;
 insert into medar_pickup_lines values(id,'prom-999112','Стара назва',2,100,70,'piece');
 y:=jsonb_build_array((x->0)||'{"salesUnit":"piece"}');
 v:=public.medar_repeat_quote_v1('cod',h,null);
 assert v='{"lines":[{"productId":"prom-999112","quantity":2,"variantIndex":0,"name":"Поточна назва","unitPriceMinor":52000,"salesUnit":"piece"}]}'::jsonb;
 assert public.medar_repeat_quote_v1('items',null,y)=v;
 assert public.medar_repeat_quote_v1('cod',k,null) is null;
 assert public.medar_repeat_quote_v1('cod',h,y) is null;
 assert public.medar_repeat_quote_v1('items',h,y) is null;
 assert public.medar_repeat_quote_v1('items',null,y||y)='{"error":"unavailable_items"}'::jsonb;
 assert public.medar_repeat_quote_v1('items',null,jsonb_build_array((y->0)||'{"salesUnit":"kilogram"}'))='{"error":"unavailable_items"}'::jsonb;
 insert into medar_cod_tests(token_hash,carrier,items,lines,subtotal_kop,delivery_kop)
 values(k,'novaposhta',x,jsonb_build_array((y->0)||'{"priceKop":100}'),200,7000);
 assert public.medar_repeat_quote_v1('cod',k,null) is null;
 insert into medar_cod_receipt_details values(k,h,true,'',200,0);
 assert public.medar_repeat_quote_v1('cod',k,null)=v;
 insert into medar_card_tests(token_hash,items,lines,amount_kop,state) values(card,x,'[]',200,'paid') returning reference into ref;
 assert public.medar_repeat_quote_v1('card',card,null) is null;
 insert into medar_catalog_card_receipts values(ref,h,'',0,0,200);
 assert public.medar_repeat_quote_v1('card',card,null)=v;
 insert into medar_crm_card_windows values(ref,now(),now());
 assert public.medar_repeat_quote_v1('card',card,null) is null;
 delete from medar_crm_card_windows where reference=ref;
 update medar_card_tests set state='reversed' where reference=ref;
 assert public.medar_repeat_quote_v1('card',card,null) is null;
 update medar_products set published=false where medar_products.id='prom-999112';
 assert public.medar_repeat_quote_v1('cod',h,null)='{"error":"unavailable_items"}'::jsonb;
 update medar_products set published=true where medar_products.id='prom-999112';
 update medar_pickup_orders set state='new' where receipt_hash=h;
 assert public.medar_repeat_quote_v1('cod',h,null)='{"error":"unavailable_items"}'::jsonb;
 assert (select count(*)=1 from medar_pickup_orders where receipt_hash=h);
 assert (select count(*)=0 from medar_cart_drafts);
end $$;
rollback;
