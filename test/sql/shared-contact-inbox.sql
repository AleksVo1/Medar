-- Isolated synthetic contact dataset only. No external calls.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
 request_a text:=repeat('a',64); actor_a text:=repeat('b',64);
 fixture_topic text:='Допомога з вибором меду'; result jsonb; page jsonb; second_page jsonb; selected_id uuid; i int;
 submit_sig text:='public.medar_contact_submit_v1(text,text,text,text,text,text)';
begin
 assert not has_function_privilege('anon',submit_sig,'EXECUTE');
 assert not has_function_privilege('authenticated','public.medar_contact_inbox_v1(bigint)','EXECUTE');
 assert not has_function_privilege('authenticated','public.medar_contact_detail_v1(uuid)','EXECUTE');
 assert has_function_privilege('service_role','public.medar_contact_inbox_v1(bigint)','EXECUTE');
 assert not has_table_privilege('service_role','public.medar_contact_inquiries','SELECT');
 assert not has_table_privilege('authenticated','public.medar_contact_inquiries','SELECT');
 assert public.medar_contact_submit_v1(request_a,actor_a,'Fixture','@fixture_handle',fixture_topic,E'text\nline')->>'created'='true';
 assert public.medar_contact_submit_v1(request_a,actor_a,'Fixture','@fixture_handle',fixture_topic,E'text\nline')->>'created'='false';
 assert public.medar_contact_submit_v1(request_a,actor_a,'Changed','@fixture_handle',fixture_topic,E'text\nline')->>'error'='conflict';
 assert (select count(*)=1 from public.medar_contact_inquiries);
 assert (select sum(count)=3 from public.medar_contact_limits); -- one admission, three buckets
 begin
  perform public.medar_contact_submit_v1(repeat('c',64),actor_a,'Fixture','invalid contact',fixture_topic,'text');
  assert false,'invalid contact not rejected';
 exception when sqlstate 'PT400' then null; end;
 -- A spent actor bucket keeps personal detail out of inbox; replay still works.
 update public.medar_contact_limits set count=6 where scope='actor';
 begin
  perform public.medar_contact_submit_v1(repeat('c',64),actor_a,'Fixture','@fixture_handle',fixture_topic,'text');
  assert false,'rate cap not enforced';
 exception when sqlstate 'PT429' then null; end;
 assert (select sum(count)=8 from public.medar_contact_limits);
 assert public.medar_contact_submit_v1(request_a,actor_a,'Fixture','@fixture_handle',fixture_topic,E'text\nline')->>'created'='false';
 -- Fill a global budget via a synthetic fixture; later bucket rejection rolls back the actor budget.
 update public.medar_contact_limits set count=12 where scope='burst';
 begin
  perform public.medar_contact_submit_v1(repeat('c',64),repeat('d',64),'Fixture','@fixture_handle',fixture_topic,'text');
  assert false,'burst cap not enforced';
 exception when sqlstate 'PT429' then null; end;
 assert not exists(select from public.medar_contact_limits where actor=repeat('d',64));
 assert (select count(*)=1 from public.medar_contact_inquiries);

 select id into strict selected_id from public.medar_contact_inquiries where request_hash=request_a;
 -- Pad pages intentionally without creating external or user traffic.
 for i in 1..51 loop
  insert into public.medar_contact_inquiries(request_hash,name,contact,topic,message)
  values(lpad(to_hex(i),64,'0'),'Private fixture','+380500000000',fixture_topic,'Private synthetic message');
 end loop;
 page:=public.medar_contact_inbox_v1(null);
 assert jsonb_array_length(page->'inquiries')=50 and page->>'nextBefore'=page->'inquiries'->49->>'sequence';
 second_page:=public.medar_contact_inbox_v1((page->>'nextBefore')::bigint);
 assert jsonb_array_length(second_page->'inquiries')=2 and second_page->'nextBefore'='null';
 assert (page::text||second_page::text) !~ 'Private|contact|message|request_hash|380500000000';
 assert (select count(distinct item->>'id')=52 from jsonb_array_elements((page->'inquiries')||(second_page->'inquiries')) item);
 result:=public.medar_contact_detail_v1(selected_id);
 assert result->>'name'='Fixture' and result->>'contact'='@fixture_handle' and result->>'message'=E'text\nline';
 assert not result ? 'request_hash';
 assert public.medar_contact_detail_v1('00000000-0000-0000-0000-000000000000') is null;
end $$;
rollback;
