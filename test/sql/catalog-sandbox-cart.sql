-- Run on an empty disposable test DB with migrations 001–020 applied.
-- Seed only local fixture IDs. Roll back all fixtures and simulated activity.
begin;
set local plpgsql.check_asserts=on;
insert into public.medar_prom_catalog_categories(id,name) values ('973199','Test');
insert into public.medar_products(id,sku,name,price_kop,published) values
 ('test-cart-piece','test-cart-piece','Piece',47999,true),
 ('test-cart-weight','test-cart-weight','Weight',1999,true);
insert into public.medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,
 declared_sales_unit,image_urls,characteristics,stock_quantity_milli,purchase_cost_minor)
 values ('973191','test-cart-piece','973199','piece','шт','[]','[]',1000,34999),
        ('973192','test-cart-weight','973199','100g','100г','[]','[]',500,999);

do $$
declare
 cart jsonb:='[{"productId":"test-cart-piece","variantIndex":0,"quantity":1}]';
 weight jsonb:='[{"productId":"test-cart-weight","variantIndex":0,"quantity":1}]';
 hold1 text:=repeat('e',64); hold2 text:=repeat('d',64);
 f jsonb; public_row jsonb;
begin
 assert public.medar_cod_catalog_ready_v1();
 assert not has_function_privilege('anon','public.medar_cod_catalog_create_v1(text,text,jsonb)','EXECUTE');
 assert not has_table_privilege('authenticated','public.medar_catalog_test_holds','SELECT');
 assert has_function_privilege('service_role','public.medar_cod_catalog_create_v1(text,text,jsonb)','EXECUTE');
 select value into public_row from jsonb_array_elements(public.medar_prom_catalog_v1()->'products') where value->>'id'='test-cart-weight';
 assert public_row->'inStock'='false'::jsonb and not (public_row ?| array['purchaseCost','stockQuantityMilli','costMinor']);
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart||weight)->>'error'='insufficient_stock';
 assert not exists(select from public.medar_cod_tests where token_hash=hold1);
 assert not exists(select from public.medar_catalog_test_holds where token_hash=hold1);
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',jsonb_set(cart,'{0,variantIndex}','1'))->>'error'='unsupported_item';
 update public.medar_store_settings set pickup=false where id=1;
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart)->>'error'='unsupported_carrier';
 update public.medar_store_settings set pickup=true where id=1;
 update public.medar_payment_settings set mode='off' where id=1;
 assert not public.medar_cod_catalog_ready_v1();
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart)->>'error'='unavailable';
 update public.medar_payment_settings set mode='sandbox' where id=1;
 update public.medar_products set published=false where id='test-cart-piece';
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart)->>'error'='unsupported_item';
 update public.medar_products set published=true where id='test-cart-piece';
 update public.medar_prom_catalog_products set archived_at=now() where product_id='test-cart-piece';
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart)->>'error'='unsupported_item';
 update public.medar_prom_catalog_products set archived_at=null,stock_quantity_milli=null where product_id='test-cart-piece';
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart)->>'error'='insufficient_stock';
 update public.medar_prom_catalog_products set stock_quantity_milli=1000 where product_id='test-cart-piece';
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',jsonb_set(cart,'{0,quantity}','2'))->>'error'='insufficient_stock';
 f:=public.medar_cod_catalog_create_v1(hold1,'pickup',cart);
 assert f='{"created":true,"status":"unpaid"}'::jsonb;
 assert (select subtotal_kop=47999 and delivery_kop=0 and lines->0->>'priceKop'='47999'
   from public.medar_cod_tests where token_hash=hold1);
 assert (select stock_quantity_milli=1000 and purchase_cost_minor=34999 from public.medar_prom_catalog_products where product_id='test-cart-piece');
 assert public.medar_cod_status(hold1)='unpaid';
 assert public.medar_cod_catalog_create_v1(hold2,'pickup',cart)->>'error'='insufficient_stock';
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart)->'created'='false'::jsonb;
 assert public.medar_cod_catalog_create_v1(hold1,'ukrposhta',cart)->>'error'='conflict';
 update public.medar_catalog_test_holds set expires_at=now()-interval '1 minute' where token_hash=hold1;
 assert public.medar_cod_catalog_create_v1(hold1,'pickup',cart)->'created'='false'::jsonb;
 update public.medar_products set price_kop=12345 where id='test-cart-piece';
 assert public.medar_cod_catalog_create_v1(hold2,'ukrposhta',cart)->'created'='true'::jsonb;
 assert (select subtotal_kop=12345 and delivery_kop=4500 from public.medar_cod_tests where token_hash=hold2);
 assert (select count(*)=2 from public.medar_catalog_test_holds where token_hash in(hold1,hold2));
end $$;
rollback;
