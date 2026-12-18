-- Isolated integration fixture, no gateway calls. Requires freshly migrated DB.
begin;
set local plpgsql.check_asserts=on;
do $$
declare i integer; ref text; st text; r jsonb; second_page jsonb; combined jsonb; old_ids text[]:=array[]::text[];
begin
 assert not has_function_privilege('anon','public.medar_cod_card_orders_v1(text)','execute');
 assert not has_function_privilege('authenticated','public.medar_cod_card_orders_v1(text)','execute');
 assert has_function_privilege('service_role','public.medar_cod_card_orders_v1(text)','execute');
 for i in 1..53 loop
   st:=(array['paid','reversed','pending','creating','failed','expired'])[1+(i%6)];
   insert into public.medar_card_tests(token_hash,items,lines,amount_kop,carrier,state,invoice_url,created_at)
   values(lpad(to_hex(i),64,'0'),'[]','[{"name":"Мед","quantity":1,"priceKop":500,"private":"never"}]',
     500,'pickup',st,case when st='pending' then 'https://fixture.invalid/invoice' end,'2026-01-01T00:00:00Z') returning reference into ref;
   if i<53 then -- old pilot outside catalog must never enter this list
     insert into public.medar_catalog_card_receipts values(ref,repeat('c',64),'FIXTURE',0,0,500);
     if i in (2,3) then
       insert into public.medar_crm_card_windows(reference,deadline) values(ref,now()-interval '1 minute');
       old_ids:=array_append(old_ids,left(encode(sha256(decode(substr(ref,3),'hex')),'hex'),32));
     end if;
     if i=6 then insert into public.medar_crm_card_windows values(ref,now(),now());end if;
   end if;
 end loop;
 r:=public.medar_cod_card_orders_v1(null);
 assert jsonb_array_length(r->'orders')=50 and r->>'nextBefore'=r->'orders'->49->>'id';
 second_page:=public.medar_cod_card_orders_v1(r->>'nextBefore');
 assert jsonb_array_length(second_page->'orders')=2 and second_page->'nextBefore'='null';
 combined:=(r->'orders')||(second_page->'orders');
 assert (select count(distinct x->>'id')=52 and count(distinct x->>'state')=6 and count(*) filter(where (x->>'reviewRequired')::boolean)=1
   from jsonb_array_elements(combined) x);
 assert (select count(*)=2 and bool_and(x->>'state'='expired') from jsonb_array_elements(combined) x where (x->>'id')=any(old_ids));
 assert (select count(*)=2 from public.medar_card_tests where state in ('creating','pending')
      and left(encode(sha256(decode(substr(reference,3),'hex')),'hex'),32)=any(old_ids)); -- read never mutates
 assert (select bool_and(x->'state'='"paid"'::jsonb) from jsonb_array_elements(combined) x where (x->>'reviewRequired')::boolean);
 assert (select bool_and(x->'lines'='[{"name":"Мед","quantity":1,"unitPriceMinor":500}]'::jsonb) from jsonb_array_elements(combined) x);
 assert combined::text !~ 'fixture.invalid|FIXTURE|token_hash|never|MD[0-9a-f]{32}';
 assert public.medar_cod_card_orders_v1(repeat('0',32))='{"orders":[],"nextBefore":null}'::jsonb;
end $$;
rollback;
