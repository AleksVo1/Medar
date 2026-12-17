-- Isolated fixtures only. All local test writes rolled back.
begin;
set local plpgsql.check_asserts=on;
insert into public.medar_prom_catalog_categories(id,name) values ('979980','test');
insert into public.medar_products(id,sku,name,price_kop,published) values ('checkout-only-901','fixture-901','Fixture',120000,true);
insert into public.medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,image_urls,characteristics,stock_quantity_milli)
 values ('979981','checkout-only-901','979980','piece','шт','[]','[]',2000);
update public.medar_payment_settings set mode='sandbox' where id=1;
update public.medar_promo_settings set enabled=true,code='LOCAL20',percent=20 where id=1;
do $$
declare cart jsonb:='[{"productId":"checkout-only-901","variantIndex":0,"quantity":1}]';
 h text:=repeat('2',64); b text:=repeat('3',64); c text:=repeat('4',64); sig text:=repeat('d',64); r jsonb;
begin
 assert public.medar_cod_catalog_ready_v2();
 assert not has_function_privilege('anon','public.medar_cod_order_v2(text,jsonb,text,text,boolean,text,integer)','EXECUTE');
 assert not has_table_privilege('authenticated','public.medar_cod_receipt_details','SELECT');
 assert public.medar_cod_order_v2(h,cart,'novaposhta',sig,true,'NOTVALID',0)->>'error'='invalid_promo';
 assert public.medar_cod_order_v2(h,cart,'novaposhta',sig,true,'LOCAL20',1)->>'error'='invalid_promo';
 assert not exists(select from public.medar_catalog_test_holds where token_hash=h);
 assert not exists(select from public.medar_cod_tests where token_hash=h);
 assert public.medar_cod_order_v2(h,cart,'novaposhta',sig,true,'LOCAL20',24000)->>'created'='true';
 assert (select subtotal_kop=96000 and delivery_kop=7000 and amount_kop=103000 from public.medar_cod_tests where token_hash=h);
 assert public.medar_cod_order_v2(h,cart,'novaposhta',sig,true,'LOCAL20',24000)->>'created'='false';
 assert public.medar_cod_order_v2(h,cart,'novaposhta',repeat('a',64),true,'LOCAL20',24000)->>'error'='conflict';
 r:=public.medar_card_catalog_reserve_v1(b,cart,'pickup',sig,'',0);
 assert r ? 'reference',r::text;
 assert public.medar_cod_order_v2(c,cart,'pickup',sig,true,null,0)->>'error'='insufficient_stock';
 assert not exists(select from public.medar_catalog_test_holds where token_hash=c);
 assert not exists(select from public.medar_cod_tests where token_hash=c);
end $$;
rollback;
