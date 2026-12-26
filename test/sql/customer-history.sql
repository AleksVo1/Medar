-- Synthetic only; verifies scope, phone identity matching (migration 202612230010) and bounded keyset pages.
begin;
set local plpgsql.check_asserts=on;
do $$
declare i integer; anchor uuid; later_id uuid; oid uuid; r jsonb; page2 jsonb; rows jsonb; nm text; ph text; fn text;
begin
 foreach fn in array array['medar_cod_customers_v1(bigint)','medar_cod_customer_history_v1(uuid,bigint)'] loop
   assert not has_function_privilege('anon',fn,'execute') and not has_function_privilege('authenticated',fn,'execute');
   assert has_function_privilege('service_role',fn,'execute');
 end loop;
 assert public.medar_cod_customers_v1(null)='{"customers":[],"nextBefore":null}'::jsonb;
 for i in 1..55 loop
   nm:=case when i=1 then 'Олена Сім' when i<=27 then '  ОЛЕНА   СІМ ' when i=28 then 'Інша Особа' else 'Олена Сім' end;
   ph:=case when i<=28 then '+380500000000' else '+380'||lpad(i::text,9,'0') end;
   insert into public.medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor)
     values(lpad(to_hex(i),64,'0'),lpad(to_hex(i+100),64,'0'),nm,ph,500,0) returning id into oid;
   insert into public.medar_pickup_lines values(oid,'prod-1','Мед',1,500,100,'piece');
   if i=1 then anchor:=oid; elsif i=2 then later_id:=oid; end if;
 end loop;
 r:=public.medar_cod_customers_v1(null);
 page2:=public.medar_cod_customers_v1((r->>'nextBefore')::bigint);
 rows:=(r->'customers')||(page2->'customers');
 assert jsonb_array_length(r->'customers')=25 and jsonb_array_length(page2->'customers')=3 and page2->'nextBefore'='null';
 assert (select count(distinct x->>'id')=28 from jsonb_array_elements(rows) x);
 assert (select count(*)=1 from jsonb_array_elements(rows) x where x->>'id'=anchor::text and (x->>'orderCount')::int=28);
 assert (select count(*)=1 from jsonb_array_elements(rows) x where x->>'phone'='+380500000000');
 r:=public.medar_cod_customer_history_v1(anchor,null);page2:=public.medar_cod_customer_history_v1(anchor,(r->>'nextBefore')::bigint);
 rows:=(r->'orders')||(page2->'orders');
 assert jsonb_array_length(r->'orders')=25 and jsonb_array_length(page2->'orders')=3 and page2->'nextBefore'='null';
 assert (select count(distinct x->>'id')=28 from jsonb_array_elements(rows) x);
 assert (rows->27->>'id')::uuid=anchor and rows::text !~ 'receipt_hash|cost|phone|request_hash';
 assert r->'orders'->0->'lines'='[{"productId":"prod-1","variantIndex":0,"name":"Мед","quantity":1,"salesUnit":"piece"}]'::jsonb;
 assert public.medar_cod_customer_history_v1(later_id,null)='{"error":"not_found"}'::jsonb;
 assert public.medar_cod_customer_history_v1(gen_random_uuid(),null)='{"error":"not_found"}'::jsonb;
end $$;
rollback;
