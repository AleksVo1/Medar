-- Synthetic identities only. Disposable native PG, no preexisting DB.
set plpgsql.check_asserts=on;
do $$
declare actor uuid:='10000000-1111-4111-8111-100000000001'; other uuid:='20000000-2222-4222-8222-200000000002';
 anchor uuid; alias_id uuid; same_phone uuid; manual uuid; note_id uuid; pick_note uuid; contact uuid; res jsonb; i int;
 r1 uuid:='10000000-0000-4000-8000-000000000001'; r2 uuid:='10000000-0000-4000-8000-000000000002';
 r3 uuid:='10000000-0000-4000-8000-000000000003'; r4 uuid:='10000000-0000-4000-8000-000000000004';
 r5 uuid:='10000000-0000-4000-8000-000000000005';
begin
 assert not has_function_privilege('anon','medar_cod_crm_customer_search_v1(text,text,bigint)','execute');
 assert not has_function_privilege('authenticated','medar_cod_crm_customer_detail_v1(text,uuid,bigint)','execute');
 assert not has_function_privilege('authenticated','medar_cod_crm_customer_write_v1(uuid,uuid,text,text,text,uuid,integer,text,text,text)','execute');
 assert has_function_privilege('service_role','medar_cod_crm_customer_write_v1(uuid,uuid,text,text,text,uuid,integer,text,text,text)','execute');
 assert not has_table_privilege('service_role','medar_crm_customer_notes','SELECT');
 assert not has_table_privilege('service_role','medar_crm_manual_customers','INSERT');
 assert not has_table_privilege('service_role','medar_crm_customer_commands','SELECT');
 assert medar_cod_crm_customers_ready_v1();

 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor)
  values(repeat('1',64),repeat('2',64),'Fixture A','+380500000721',1000,0) returning id into anchor;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor)
  values(repeat('2',64),repeat('3',64),'fixture  a','+380500000721',1000,0) returning id into alias_id;
 insert into medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor)
  values(repeat('3',64),repeat('4',64),'Fixture B','+380500000721',1000,0) returning id into same_phone;
 insert into medar_pickup_lines(order_id,product_id,name,quantity,unit_price_minor,sales_unit)
  select a,'prom-721','Fixture item',1,1000,'piece' from unnest(array[anchor,alias_id,same_phone]) x(a);

 res:=medar_cod_crm_customer_search_v1('pickup','+380500000721',null);
 assert jsonb_array_length(res->'customers')=2 and res->'customers'->1->>'id'=anchor::text;
 assert res->'customers'->1->>'orderCount'='2' and res->'customers'->1->>'phoneLast4'='0721';
 assert not (res::text ~ '[+]380|receipt_hash|actor_id');
 assert medar_cod_crm_customer_search_v1('pickup','FiXtUrE',null)->'customers'->1->>'id'=anchor::text;
 assert medar_cod_crm_customer_search_v1('pickup','A',null)->>'error'='invalid';
 assert medar_cod_crm_customer_search_v1('pickup','+380500',null)->>'error'='invalid';
 assert medar_cod_crm_customer_detail_v1('pickup',alias_id,null)->>'error'='not_found';
 assert medar_cod_crm_customer_detail_v1('pickup',anchor,null)->'customer'->>'phone'='+380500000721';
 assert jsonb_array_length(medar_cod_customer_history_v1(anchor,null)->'orders')=2;
 assert medar_cod_customer_history_v1(alias_id,null)->>'error'='not_found';

 res:=medar_cod_crm_customer_write_v1(r1,actor,repeat('a',64),'create','manual',null,null,'Fixture A','+380500000721',null);
 assert res->>'created'='true' and res->>'revision'='1',res::text;
 manual:=(res->>'id')::uuid;
 assert manual<>anchor and medar_cod_crm_customer_detail_v1('pickup',manual,null)->>'error'='not_found';
 assert medar_cod_crm_customer_detail_v1('manual',anchor,null)->>'error'='not_found';
 assert medar_cod_crm_customer_write_v1(r1,actor,repeat('a',64),'create','manual',null,null,'Fixture A','+380500000721',null)->>'created'='false';
 assert medar_cod_crm_customer_write_v1(r1,other,repeat('a',64),'create','manual',null,null,'Fixture A','+380500000721',null)->>'error'='conflict';
 assert medar_cod_crm_customer_write_v1(r1,actor,repeat('f',64),'create','manual',null,null,'Other fixture','+380500000722',null)->>'error'='conflict';
 assert medar_cod_crm_customer_write_v1(r2,actor,repeat('b',64),'create','manual',null,null,'fixture  a','+380500000721',null)->>'error'='duplicate';
 assert not exists(select from medar_crm_customer_commands where request_id=r2);
 res:=medar_cod_crm_customer_write_v1(r2,actor,repeat('b',64),'update','manual',manual,1,'Updated fixture','+380500000722',null);
 assert res->>'revision'='2' and res->>'created'='true';
 assert medar_cod_crm_customer_write_v1(r5,actor,repeat('e',64),'update','manual',manual,1,'Fixture change','+380500000723',null)->>'error'='conflict';
 assert medar_cod_crm_customer_detail_v1('manual',manual,null)->'customer'->>'phone'='+380500000722';

 res:=medar_cod_crm_customer_write_v1(r3,actor,repeat('c',64),'note','manual',manual,2,null,null,E'Fixture note \nsecond line');
 assert res->>'revision'='3' and res->>'created'='true',res::text;
 note_id:=(res->>'noteId')::uuid;
 res:=medar_cod_crm_customer_write_v1(r3,actor,repeat('c',64),'note','manual',manual,2,null,null,E'Fixture note \nsecond line');
 assert res->>'created'='false' and (res->>'noteId')::uuid=note_id;
 assert medar_cod_crm_customer_write_v1(r4,actor,repeat('d',64),'note','pickup',alias_id,1,null,null,'Not an anchor')->>'error'='not_found';
 assert medar_cod_crm_customer_write_v1(r4,actor,repeat('d',64),'update','pickup',anchor,1,'Name','+380500000721',null)->>'error'='invalid';
 res:=medar_cod_crm_customer_write_v1(r4,actor,repeat('d',64),'note','pickup',anchor,1,null,null,'Exact fixture anchor');
 assert res->>'revision'='2' and res->>'created'='true',res::text;
 pick_note:=(res->>'noteId')::uuid;
 assert (select count(*) from medar_crm_customer_notes)=2;
 assert (select author_id from medar_crm_customer_notes where id=pick_note)=actor;
 res:=medar_cod_crm_customer_detail_v1('pickup',anchor,null);
 assert res->'notes'->0->>'authorRole'='owner' and res->'notes'->0->>'id'=pick_note::text and res->'customer'->>'revision'='2';
 assert not (res::text ~ 'actor_id|authorId|10000000-1111');
 assert medar_cod_crm_customer_detail_v1('pickup',same_phone,null)->'notes'='[]'::jsonb;
 assert medar_cod_crm_customer_detail_v1('manual',manual,null)->'notes'->0->>'id'=note_id::text;

 -- Adjacent 039 remains an unrelated inbox; matching phone/name does not merge.
 res:=medar_contact_submit_v1(repeat('9',64),repeat('8',64),'Fixture A','+380500000721','Допомога з вибором меду','Synthetic private question');
 assert res->>'created'='true';
 select id into contact from medar_contact_inquiries where request_hash=repeat('9',64);
 assert medar_contact_detail_v1(contact)->>'message'='Synthetic private question';
 assert medar_cod_crm_customer_detail_v1('pickup',contact,null)->>'error'='not_found';
 assert medar_cod_crm_customer_detail_v1('manual',contact,null)->>'error'='not_found';
 assert not (medar_cod_crm_customer_search_v1('pickup','',null)::text ~ 'private question');
 assert not (medar_cod_crm_customer_search_v1('manual','',null)::text ~ 'private question');

 insert into medar_crm_manual_customers(name,phone)
 select 'Test page '||n,'+380500000'||lpad(n::text,3,'0') from generate_series(1,29) n;
 res:=medar_cod_crm_customer_search_v1('manual','',null);
 assert jsonb_array_length(res->'customers')=25 and res->>'nextBefore' is not null;
 res:=medar_cod_crm_customer_search_v1('manual','',(res->>'nextBefore')::bigint);
 assert jsonb_array_length(res->'customers')=5 and res->'nextBefore'='null';

 insert into medar_crm_customer_notes(manual_id,body,author_id) select manual,'Synthetic note '||n,actor from generate_series(1,27) n;
 res:=medar_cod_crm_customer_detail_v1('manual',manual,null);
 assert jsonb_array_length(res->'notes')=25 and res->>'nextBefore' is not null;
 res:=medar_cod_crm_customer_detail_v1('manual',manual,(res->>'nextBefore')::bigint);
 assert jsonb_array_length(res->'notes')=3 and res->'nextBefore'='null';

 raise notice 'customer checks: roles, masking, exact anchors, duplicate detection, CAS and idempotence, note authors, isolation from inbox, pagination PASS';
end $$;
