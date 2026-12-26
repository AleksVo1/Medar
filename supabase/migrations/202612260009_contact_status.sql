begin;

alter table public.medar_contact_inquiries
  add column status text not null default 'new' check (status in ('new','done'));
create index medar_contact_status_sequence on public.medar_contact_inquiries(status,sequence_no desc);

create function public.medar_contact_inbox_v2(p_before bigint,p_status text)
returns jsonb language sql stable security definer set search_path='' as $$
  with page as materialized (
    select id,sequence_no,created_at,topic,status from public.medar_contact_inquiries
    where (p_before is null or sequence_no < p_before) and (p_status is null or status = p_status)
    order by sequence_no desc limit 51
  ), visible as (select * from page order by sequence_no desc limit 50)
  select jsonb_build_object(
    'inquiries',coalesce(jsonb_agg(jsonb_build_object('id',id,'sequence',sequence_no,
      'createdAt',created_at,'topic',topic,'status',status) order by sequence_no desc),'[]'::jsonb),
    'nextBefore',case when (select count(*) from page)>50 then min(sequence_no) end,
    'counts',(select jsonb_build_object('new',count(*) filter(where status='new'),
      'done',count(*) filter(where status='done')) from public.medar_contact_inquiries)
  ) from visible
$$;

create or replace function public.medar_contact_detail_v1(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',id,'createdAt',created_at,'name',name,'contact',contact,
    'topic',topic,'message',message,'status',status) from public.medar_contact_inquiries where id=p_id
$$;

create function public.medar_contact_set_status_v1(p_id uuid,p_status text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  update public.medar_contact_inquiries set status=p_status where id=p_id;
  if not found then return null; end if;
  return (select jsonb_build_object('id',p_id,'status',p_status,'counts',
    jsonb_build_object('new',count(*) filter(where status='new'),'done',count(*) filter(where status='done')))
    from public.medar_contact_inquiries);
end
$$;

revoke all on function public.medar_contact_inbox_v2(bigint,text),public.medar_contact_set_status_v1(uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.medar_contact_inbox_v2(bigint,text),public.medar_contact_set_status_v1(uuid,text)
  to service_role;
notify pgrst,'reload schema';
commit;
