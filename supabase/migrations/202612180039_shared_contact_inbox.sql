-- Contact submissions are a separate private inbox, never public comments or customers.
-- No import of browser data, notifications, automatic deletion, or checkout dependency.
begin;
create table public.medar_contact_inquiries (
 id uuid primary key default gen_random_uuid(),
 sequence_no bigint generated always as identity unique not null,
 request_hash text unique not null check(request_hash ~ '^[0-9a-f]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 name text not null check(char_length(name) between 1 and 80 and length(btrim(name))>0 and name !~ '[[:cntrl:]]'),
 contact text not null check(contact ~ '^([+][1-9][0-9]{6,14}|@[a-z][a-z0-9_]{4,31})$'),
 topic text not null check(topic in ('Допомога з вибором меду','Подарункові та корпоративні бокси',
  'Питання щодо доставки (НП / Укрпошта)','Пропозиція для партнерів-пасічників')),
 message text not null check(char_length(message) between 1 and 2000 and length(btrim(message, E' \n\t'))>0
  and regexp_replace(message,E'[\n\t]','','g') !~ '[[:cntrl:]]')
);
create table public.medar_contact_limits (
 scope text not null check(scope in ('actor','burst','overall')),
 actor text not null check(actor ~ '^[0-9a-f]{64}$' or actor='global'),
 bucket timestamptz not null,
 count integer not null check(count between 1 and 120),
 primary key(scope,actor,bucket)
);
create index medar_contact_limits_expiry on public.medar_contact_limits(bucket);
alter table public.medar_contact_inquiries enable row level security;
alter table public.medar_contact_limits enable row level security;
revoke all on public.medar_contact_inquiries,public.medar_contact_limits from public,anon,authenticated,service_role;
revoke all on sequence public.medar_contact_inquiries_sequence_no_seq from public,anon,authenticated,service_role;

create function public.medar_contact_submit_v1(p_request_hash text,p_actor text,p_name text,p_contact text,p_topic text,p_message text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare current_row public.medar_contact_inquiries; t timestamptz; h timestamptz; m timestamptz; bucket_kind record; admitted integer;
begin
 if p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
    or p_actor is null or p_actor !~ '^[0-9a-f]{64}$'
    or p_name is null or char_length(p_name) not between 1 and 80 or length(btrim(p_name))=0 or p_name ~ '[[:cntrl:]]'
    or p_contact is null or p_contact !~ '^([+][1-9][0-9]{6,14}|@[a-z][a-z0-9_]{4,31})$'
    or p_topic is null or p_topic not in ('Допомога з вибором меду','Подарункові та корпоративні бокси',
      'Питання щодо доставки (НП / Укрпошта)','Пропозиція для партнерів-пасічників')
    or p_message is null or char_length(p_message) not between 1 and 2000 or length(btrim(p_message,E' \n\t'))=0
    or regexp_replace(p_message,E'[\n\t]','','g') ~ '[[:cntrl:]]'
    then raise sqlstate 'PT400' using message='invalid';
 end if;
 -- One short transaction for the idempotency check, budget and write. No
 -- outbound calls occur under this lock. A refused budget never spends another.
 perform pg_advisory_xact_lock(686432110039);
 select * into current_row from public.medar_contact_inquiries where request_hash=p_request_hash;
 if found then
   if (current_row.name,current_row.contact,current_row.topic,current_row.message)
      is distinct from (p_name,p_contact,p_topic,p_message) then return '{"error":"conflict"}'; end if;
   return '{"created":false}';
 end if;
 t:=clock_timestamp();h:=date_trunc('hour',t,'UTC');m:=date_trunc('minute',t,'UTC');
 delete from public.medar_contact_limits where bucket<h-interval '1 hour';
 for bucket_kind in select * from (values ('actor',p_actor,h,6,interval '1 hour'),
     ('burst','global',m,12,interval '1 minute'),('overall','global',h,120,interval '1 hour'))
     v(scope,actor,bucket,max_count,period) loop
   insert into public.medar_contact_limits as limits(scope,actor,bucket,count)
    values(bucket_kind.scope,bucket_kind.actor,bucket_kind.bucket,1)
    on conflict (scope,actor,bucket) do update set count=limits.count+1 where limits.count<bucket_kind.max_count
    returning count into admitted;
   if admitted is null then
     raise sqlstate 'PT429' using message='rate_limit',
       detail=greatest(1,ceil(extract(epoch from bucket_kind.bucket+bucket_kind.period-t)))::integer::text;
   end if;
 end loop;
 insert into public.medar_contact_inquiries(request_hash,name,contact,topic,message,created_at)
   values(p_request_hash,p_name,p_contact,p_topic,p_message,t);
 return '{"created":true}';
end $$;

create function public.medar_contact_inbox_v1(p_before bigint)
returns jsonb language sql stable security definer set search_path='' as $$
 with page as materialized (
  select id,sequence_no,created_at,topic from public.medar_contact_inquiries
   where p_before is null or sequence_no<p_before
   order by sequence_no desc limit 51
 ), visible as (select * from page order by sequence_no desc limit 50)
 select jsonb_build_object('inquiries',coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'sequence',sequence_no,'createdAt',created_at,'topic',topic) order by sequence_no desc),'[]'::jsonb),
   'nextBefore',case when (select count(*) from page)>50 then min(sequence_no) end)
 from visible
$$;

create function public.medar_contact_detail_v1(p_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',id,'createdAt',created_at,'name',name,'contact',contact,'topic',topic,'message',message)
 from public.medar_contact_inquiries where id=p_id
$$;

revoke all on function public.medar_contact_submit_v1(text,text,text,text,text,text),
 public.medar_contact_inbox_v1(bigint),public.medar_contact_detail_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.medar_contact_submit_v1(text,text,text,text,text,text),
 public.medar_contact_inbox_v1(bigint),public.medar_contact_detail_v1(uuid) to service_role;
notify pgrst,'reload schema';
commit;
