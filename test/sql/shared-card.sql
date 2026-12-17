-- Disposable transaction; no live requests, no real stock mutation.
begin;
set local plpgsql.check_asserts=on;
insert into public.medar_prom_catalog_categories(id,name) values ('979411','Fixture');
insert into public.medar_products(id,sku,name,price_kop,published) values('new-prom-honey','quick-qa','Мед',120000,true);
insert into public.medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,image_urls,characteristics,stock_quantity_milli)
 values('979411','new-prom-honey','979411','piece','шт','[]','[]',1000);
update public.medar_promo_settings set enabled=true,code='LOCALQA',percent=20 where id=1;
do $$
declare cart jsonb:='[{"productId":"new-prom-honey","quantity":1,"variantIndex":0}]';
 h text:=repeat('a',64); details text:=repeat('d',64); out jsonb; ref text;
begin
 assert public.medar_card_catalog_ready_v1();
 assert not has_function_privilege('anon','public.medar_card_catalog_reserve_v1(text,jsonb,text,text,text,integer)','execute');
 assert not has_table_privilege('authenticated','public.medar_catalog_card_receipts','select');
 assert public.medar_card_catalog_reserve_v1(h,cart,'pickup',details,'BAD',0)->>'error'='invalid_promo';
 assert public.medar_card_catalog_reserve_v1(h,cart,'pickup',details,'LOCALQA',1)->>'error'='invalid_promo';
 assert not exists(select from public.medar_card_tests where token_hash=h);
 update public.medar_payment_settings set mode='off' where id=1;
 assert public.medar_card_catalog_ready_v1(); -- owner can enable it again
 assert public.medar_card_catalog_reserve_v1(h,cart,'pickup',details,'',0)->>'error'='unavailable';
 update public.medar_payment_settings set mode='sandbox' where id=1;
 out:=public.medar_cod_catalog_create_v1(repeat('b',64),'pickup',cart);
 assert out->>'status'='unpaid';
 assert public.medar_card_catalog_reserve_v1(h,cart,'pickup',details,'',0)->>'error'='insufficient_stock';
 update public.medar_catalog_test_holds set expires_at=now()-interval '1 minute' where token_hash=repeat('b',64);
 out:=public.medar_card_catalog_reserve_v1(h,cart,'novaposhta',details,'localqa',24000);
 assert (out->>'amountKop')::int=103000; -- 1200 - 240 + 70
 ref:=out->>'reference'; assert ref is not null;
 assert (out->'lines'->0->>'priceKop')::int=103000;
 assert public.medar_card_catalog_reserve_v1(h,cart,'novaposhta',details,'LOCALQA',24000)->>'error'='pending';
 assert public.medar_card_catalog_reserve_v1(h,cart,'novaposhta',repeat('c',64),'LOCALQA',24000)->>'error'='conflict';
 assert public.medar_card_catalog_reserve_v1(repeat('e',64),cart,'pickup',details,'',0)->>'error'='insufficient_stock';
 assert public.medar_card_move(ref,103000,'pending','https://fixture.invalid/invoice')='pending';
 assert public.medar_card_catalog_reserve_v1(h,cart,'novaposhta',details,'LOCALQA',24000)->>'url'='https://fixture.invalid/invoice';
 assert (select count(*)=1 from public.medar_catalog_card_holds where reference=ref);
 assert (select stock_quantity_milli=1000 from public.medar_prom_catalog_products where product_id='new-prom-honey');
 assert public.medar_card_move(ref,103000,'failed',NULL)='failed';
 assert not exists(select from public.medar_catalog_card_holds where reference=ref and expires_at>clock_timestamp());
 assert public.medar_card_catalog_reserve_v1(repeat('e',64),cart,'pickup',details,'',0)->>'amountKop'='120000';
end$$;
rollback;
