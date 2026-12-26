-- Exercise both filtered pages and a reversible status change on an existing row.
begin;
truncate public.medar_contact_inquiries;
insert into public.medar_contact_inquiries(request_hash,name,contact,topic,message)
select lpad(to_hex(i),64,'0'),'Fixture','@fixture','Допомога з вибором меду','Test'
from generate_series(1,53) as i;
do $$
declare
  first_id uuid;
  page jsonb;
begin
  assert not has_function_privilege('authenticated','public.medar_contact_set_status_v1(uuid,text)','EXECUTE');
  assert not has_function_privilege('anon','public.medar_contact_inbox_v2(bigint,text)','EXECUTE');
  select id into first_id from public.medar_contact_inquiries order by sequence_no limit 1;
  perform public.medar_contact_set_status_v1(first_id,'done');
  perform public.medar_contact_set_status_v1(first_id,'done');
  page:=public.medar_contact_inbox_v2(null,'done');
  assert page->'counts'='{"new":52,"done":1}'::jsonb;
  assert jsonb_array_length(page->'inquiries')=1 and page->'inquiries'->0->>'id'=first_id::text;
  assert page->>'nextBefore' is null;
  page:=public.medar_contact_inbox_v2(null,'new');
  assert jsonb_array_length(page->'inquiries')=50;
  page:=public.medar_contact_inbox_v2((page->>'nextBefore')::bigint,'new');
  assert jsonb_array_length(page->'inquiries')=2 and page->>'nextBefore' is null;
  assert public.medar_contact_detail_v1(first_id)->>'status'='done';
  perform public.medar_contact_set_status_v1(first_id,'new');
  assert public.medar_contact_detail_v1(first_id)->>'status'='new';
end $$;
rollback;
