-- Disposable DB regression only: no gateway, customer, stock ledger or shipment.
begin;
set local plpgsql.check_asserts=on;
do $$
declare n int; sku_id text; out jsonb; selected jsonb; k text; card_ref text; pickup_id uuid; ids text[];
begin
 assert not has_function_privilege('anon','public.medar_products_stock_snapshot_v1(text[])','execute');
 assert not has_function_privilege('authenticated','public.medar_products_stock_snapshot_v1(text[])','execute');
 assert has_function_privilege('service_role','public.medar_products_stock_snapshot_v1(text[])','execute');
 assert public.medar_products_stock_snapshot_v1(null)->>'error'='invalid';
 assert public.medar_products_stock_snapshot_v1(array['prom-810001','prom-810001'])->>'error'='invalid';
 assert public.medar_products_stock_snapshot_v1(array['prom-810001','legacy'])->>'error'='invalid';
 assert public.medar_products_stock_snapshot_v1(array(select 'prom-'||g from generate_series(1,51) g))->>'error'='invalid';
 update public.medar_payment_settings set mode='off' where id=1;
 assert public.medar_products_stock_snapshot_v1(array['prom-810001'])->>'error'='unavailable';
 update public.medar_payment_settings set mode='sandbox' where id=1;
 delete from public.medar_store_settings where id=1;
 assert public.medar_products_stock_snapshot_v1(array['prom-810001'])->>'error'='unavailable';
 insert into public.medar_store_settings(id,novaposhta,ukrposhta,pickup) values(1,true,false,false);
 insert into public.medar_prom_catalog_categories(id,name) values ('810000','Fixture');
 for n in 1..10 loop
  if n=8 then continue; end if; -- requested but absent
  sku_id:='prom-'||(810000+n);
  insert into public.medar_products(id,sku,name,price_kop,published) values(sku_id,sku_id,sku_id,1000,n<>2);
  insert into public.medar_prom_catalog_products(prom_id,product_id,category_id,sales_unit,declared_sales_unit,
    image_urls,characteristics,revision,archived_at,stock_quantity_milli,purchase_cost_minor)
   values((810000+n)::text,sku_id,'810000',case when n in(3,5) then '100g' when n in(6,7) then 'kilogram' else 'piece' end,
    'fixture','[]','[]',3,case when n=4 then now() end,case when n=3 then null when n=7 then 3400 when n in(5,6) then 2500 when n=9 then 1500 else 2000 end,222);
 end loop;
 -- The sold-out case is a real allocation of 3 units against 2.500 kg. Other
 -- lines cover same statement active/expired checkout, 036-compatible infinity.
 for n in 2..7 loop
  if n not in(2,5,6,7) then continue; end if;
  k:=lpad(to_hex(n),64,'0');sku_id:='prom-'||(810000+n);
  insert into public.medar_card_tests(token_hash,items,lines,amount_kop,state)
    values(k,'[]','[]',1000,'paid') returning reference into card_ref;
  if n=6 and exists(select from information_schema.columns where table_schema='public'
      and table_name='medar_catalog_card_holds' and column_name='committed_at') then
    execute 'insert into public.medar_catalog_card_holds(reference,product_id,quantity,expires_at,committed_at,lease_deadline_at)
      values($1,$2,3,''infinity'',now()-interval ''2 seconds'',now()-interval ''1 second'')' using card_ref,sku_id;
  else
    insert into public.medar_catalog_card_holds(reference,product_id,quantity,expires_at)
      values(card_ref,sku_id,case when n=6 then 3 else 1 end,
        case when n=7 then now()-interval '1 second' when n=6 then 'infinity'::timestamptz else now()+interval '15 seconds' end);
  end if;
 end loop;
 insert into public.medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor,state)
  values(repeat('c',64),repeat('d',64),'Synthetic Fixture','+380500000000',1000,0,'issued') returning id into pickup_id;
 insert into public.medar_pickup_lines(order_id,product_id,name,quantity,unit_price_minor,sales_unit)
  values(pickup_id,'prom-810010','Fixture',1,1000,'piece');
 ids:=array(select 'prom-'||g from generate_series(810001,810010) g);
 out:=public.medar_products_stock_snapshot_v1(ids);
 assert out->>'mode'='sandbox' and (out->>'snapshotAt')::timestamptz=statement_timestamp();
 assert jsonb_array_length(out->'rows')=8;
 assert not (out::text ~ 'purchase_cost|costMinor|hash|contact|prompt');
 selected:=out->'rows'->0;
 assert selected->>'productId'='prom-810001' and selected->>'revision'='3'
    and selected->>'availableUnits'='2' and selected->>'reservedUnits'='0';
 selected:=out->'rows'->1;
 assert selected->>'productId'='prom-810002' and selected->>'published'='false'
    and selected->'availableUnits'='null' and selected->>'reservedUnits'='1';
 selected:=out->'rows'->2;
 assert selected->>'productId'='prom-810003' and selected->'stockQuantityMilli'='null' and selected->'availableUnits'='null';
 selected:=out->'rows'->3;
 assert selected->>'productId'='prom-810005' and selected->>'salesUnit'='100g'
    and selected->>'stockQuantityMilli'='2500' and selected->>'availableUnits'='1';
 selected:=out->'rows'->4;
 assert selected->>'productId'='prom-810006' and selected->>'salesUnit'='kilogram'
    and selected->>'availableUnits'='0' and selected->>'reservedUnits'='3';
 selected:=out->'rows'->5;
 assert selected->>'productId'='prom-810007' and selected->>'availableUnits'='3' and selected->>'reservedUnits'='0';
 selected:=out->'rows'->6;
 assert selected->>'productId'='prom-810009' and selected->>'stockQuantityMilli'='1500' and selected->'availableUnits'='null';
 selected:=out->'rows'->7;
 assert selected->>'productId'='prom-810010' and selected->>'availableUnits'='1'
    and selected->>'reservedUnits'='0' and selected->>'issuedUnits'='1';
 assert public.medar_products_stock_snapshot_v1(array['prom-810008'])->'rows'='[]'::jsonb;
end $$;
rollback;
