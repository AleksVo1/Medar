-- LOCAL CANDIDATE ONLY. Requires canonical 033 pickup anchors; 039 inbox is separate and untouched.
-- Do not infer that missing historic migrations were not applied. Inspect the actual ledger before naming/applying.
begin;
create table public.medar_crm_manual_customers (
 id uuid primary key default gen_random_uuid(),
 sequence_no bigint generated always as identity unique check(sequence_no between 1 and 999999999999999),
 name text not null check(length(name) between 2 and 120 and length(btrim(name))>=2 and name !~ '[[:cntrl:]]'),
 phone text not null check(phone ~ '^[+]380[0-9]{9}$'),
 revision integer not null default 1 check(revision>0),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp()
);
create unique index medar_crm_manual_customers_exact on public.medar_crm_manual_customers(phone,public.medar_contact_name_v1(name));
create table public.medar_crm_pickup_customer_versions (
 pickup_id uuid primary key references public.medar_pickup_orders(id),
 revision integer not null default 1 check(revision>0)
);
create table public.medar_crm_customer_notes (
 id uuid primary key default gen_random_uuid(),
 sequence_no bigint generated always as identity unique check(sequence_no between 1 and 999999999999999),
 manual_id uuid references public.medar_crm_manual_customers(id),
 pickup_id uuid references public.medar_crm_pickup_customer_versions(pickup_id),
 body text not null check(length(body) between 1 and 1000 and length(btrim(body,E' \n\t'))>0
   and regexp_replace(body,E'[\n\t]','','g') !~ '[[:cntrl:]]'),
 author_id uuid not null, author_role text not null default 'owner' check(author_role='owner'),
 created_at timestamptz not null default clock_timestamp(),
 check((manual_id is null)<>(pickup_id is null))
);
create index medar_crm_customer_notes_manual on public.medar_crm_customer_notes(manual_id,sequence_no desc) where manual_id is not null;
create index medar_crm_customer_notes_pickup on public.medar_crm_customer_notes(pickup_id,sequence_no desc) where pickup_id is not null;
-- No contact or note body in the durable command journal; only a secret-scoped intent digest.
create table public.medar_crm_customer_commands (
 request_id uuid primary key, actor_id uuid not null, intent text not null check(intent ~ '^[a-f0-9]{64}$'),
 source text not null check(source in ('manual','pickup')), customer_id uuid not null,
 revision integer not null check(revision>0), note_id uuid references public.medar_crm_customer_notes(id),
 created_at timestamptz not null default clock_timestamp()
);
create index medar_crm_customer_commands_recent on public.medar_crm_customer_commands(actor_id,created_at desc);
alter table public.medar_crm_manual_customers enable row level security;
alter table public.medar_crm_pickup_customer_versions enable row level security;
alter table public.medar_crm_customer_notes enable row level security;
alter table public.medar_crm_customer_commands enable row level security;
revoke all on table public.medar_crm_manual_customers,public.medar_crm_pickup_customer_versions,
 public.medar_crm_customer_notes,public.medar_crm_customer_commands from public,anon,authenticated,service_role;
revoke all on sequence public.medar_crm_manual_customers_sequence_no_seq,public.medar_crm_customer_notes_sequence_no_seq
 from public,anon,authenticated,service_role;

-- An original first order identifies only that exact 033 phone + normalized name history.
create function public.medar_crm_pickup_anchor_v1(p_id uuid) returns setof public.medar_pickup_orders
language sql stable set search_path='' as $$
 select a.* from public.medar_pickup_orders a
 where a.id=p_id and a.mode='sandbox' and not exists(select from public.medar_pickup_orders b
   where b.mode='sandbox' and b.phone=a.phone and public.medar_contact_name_v1(b.recipient_name)=public.medar_contact_name_v1(a.recipient_name)
      and b.sequence_no<a.sequence_no)
$$;
create function public.medar_cod_crm_customers_ready_v1() returns boolean
language sql stable security definer set search_path='' as $$ select true $$;

create function public.medar_cod_crm_customer_search_v1(p_source text,p_query text,p_before bigint) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare k text; result jsonb;
begin
 if p_source is null or p_source not in ('manual','pickup') or p_query is null or length(p_query)>120
    or (length(p_query)=1) or p_query ~ '[[:cntrl:]]' or (p_before is not null and p_before not between 1 and 999999999999999)
    or (length(p_query)>0 and p_query ~ '^[+0-9 ().-]+$' and p_query !~ '^[+]380[0-9]{9}$')
 then return '{"error":"invalid"}'; end if;
 k:=public.medar_contact_name_v1(p_query);
 if p_source='manual' then
  with page as materialized (
   select * from public.medar_crm_manual_customers m where (p_before is null or m.sequence_no<p_before)
    and (k='' or (m.phone=k and k ~ '^[+]380[0-9]{9}$') or
        (k !~ '^[+]380[0-9]{9}$' and starts_with(public.medar_contact_name_v1(m.name),k)))
   order by m.sequence_no desc limit 26
  ), shown as (select * from page order by sequence_no desc limit 25)
  select jsonb_build_object('customers',coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'sequence',sequence_no,'source','manual','name',name,'phoneLast4',right(phone,4),
    'orderCount',0,'lastOrderAt',null,'revision',revision) order by sequence_no desc),'[]'),
    'nextBefore',case when (select count(*) from page)>25 then min(sequence_no) end)
  into result from shown;
 else
  with page as materialized (
   select a.id,a.phone,a.recipient_name,a.sequence_no,public.medar_contact_name_v1(a.recipient_name) as nk
   from public.medar_pickup_orders a where a.mode='sandbox' and (p_before is null or a.sequence_no<p_before)
     and (k='' or (a.phone=k and k~'^[+]380[0-9]{9}$') or
         (k !~ '^[+]380[0-9]{9}$' and starts_with(public.medar_contact_name_v1(a.recipient_name),k)))
     and not exists(select from public.medar_pickup_orders b where b.mode='sandbox' and b.phone=a.phone
       and public.medar_contact_name_v1(b.recipient_name)=public.medar_contact_name_v1(a.recipient_name) and b.sequence_no<a.sequence_no)
   order by a.sequence_no desc limit 26
  ), shown as (select * from page order by sequence_no desc limit 25)
  select jsonb_build_object('customers',coalesce(jsonb_agg(jsonb_build_object(
   'id',s.id,'sequence',s.sequence_no,'source','pickup','name',btrim(s.recipient_name),'phoneLast4',right(s.phone,4),
   'orderCount',x.n,'lastOrderAt',x.latest,'revision',coalesce(v.revision,1)) order by s.sequence_no desc),'[]'),
   'nextBefore',case when (select count(*) from page)>25 then min(s.sequence_no) end)
  into result from shown s left join public.medar_crm_pickup_customer_versions v on v.pickup_id=s.id
  cross join lateral(select count(*) n,max(o.created_at) latest from public.medar_pickup_orders o where o.mode='sandbox'
   and o.phone=s.phone and public.medar_contact_name_v1(o.recipient_name)=s.nk) x;
 end if;
 return result;
end $$;

create function public.medar_cod_crm_customer_detail_v1(p_source text,p_id uuid,p_before bigint) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare detail jsonb; notes jsonb;
begin
 if p_source='manual' then
  select jsonb_build_object('id',id,'source','manual','name',name,'phone',phone,'orderCount',0,'lastOrderAt',null,'revision',revision)
  into detail from public.medar_crm_manual_customers where id=p_id;
 elsif p_source='pickup' then
  select jsonb_build_object('id',a.id,'source','pickup','name',btrim(a.recipient_name),'phone',a.phone,
     'orderCount',g.n,'lastOrderAt',g.latest,'revision',coalesce(v.revision,1))
  into detail from public.medar_crm_pickup_anchor_v1(p_id) a
   left join public.medar_crm_pickup_customer_versions v on v.pickup_id=a.id
   cross join lateral(select count(*) n,max(o.created_at) latest from public.medar_pickup_orders o where o.mode='sandbox'
     and o.phone=a.phone and public.medar_contact_name_v1(o.recipient_name)=public.medar_contact_name_v1(a.recipient_name)) g;
 end if;
 if detail is null then return '{"error":"not_found"}'; end if;
 if p_before is not null and p_before not between 1 and 999999999999999 then return '{"error":"invalid"}'; end if;
 with page as materialized (select * from public.medar_crm_customer_notes where
    ((p_source='manual' and manual_id=p_id) or (p_source='pickup' and pickup_id=p_id)) and (p_before is null or sequence_no<p_before)
    order by sequence_no desc limit 26),
  shown as (select * from page order by sequence_no desc limit 25)
 select jsonb_build_object('notes',coalesce(jsonb_agg(jsonb_build_object('id',id,'sequence',sequence_no,'body',body,
    'authorRole',author_role,'createdAt',created_at) order by sequence_no desc),'[]'),
    'nextBefore',case when (select count(*) from page)>25 then min(sequence_no) end)
 into notes from shown;
 return jsonb_build_object('customer',detail)||notes;
end $$;

create function public.medar_cod_crm_customer_write_v1(p_request uuid,p_actor uuid,p_intent text,p_operation text,p_source text,
 p_id uuid,p_revision integer,p_name text,p_phone text,p_note text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare c public.medar_crm_customer_commands; id_out uuid; revision_out integer; note_out uuid; current_rev integer;
begin
 if p_request is null or p_request::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    or p_actor is null or p_intent is null or p_intent!~'^[a-f0-9]{64}$'
    or p_operation is null or p_operation not in('create','update','note')
    or p_source is null or p_source not in('manual','pickup')
 then return '{"error":"invalid"}'; end if;
 if p_operation='note' then
  if p_name is not null or p_phone is not null or p_note is null or length(p_note) not between 1 and 1000
     or length(btrim(p_note,E' \n\t'))=0 or regexp_replace(p_note,E'[\n\t]','','g') ~ '[[:cntrl:]]'
  then return '{"error":"invalid"}'; end if;
 else
  if p_source<>'manual' or p_note is not null or p_name is null or length(p_name) not between 2 and 120 or length(btrim(p_name))<2
     or p_name ~ '[[:cntrl:]]' or p_phone is null or p_phone !~ '^[+]380[0-9]{9}$'
  then return '{"error":"invalid"}'; end if;
 end if;
 if p_operation='create' then
  if p_id is not null or p_revision is not null then return '{"error":"invalid"}'; end if;
 elsif p_id is null or p_revision is null or p_revision not between 1 and 2147483646 then return '{"error":"invalid"}';
 end if;
 -- Short tx serialization protects cross-device replay, exact duplicate creation and revision CAS.
 -- Distinct lock independent from stock allocation, payment and 039 contact inbox.
 perform pg_advisory_xact_lock(686432110141);
 select * into c from public.medar_crm_customer_commands where request_id=p_request;
 if found then
  if c.actor_id<>p_actor or c.intent<>p_intent then return '{"error":"conflict"}'; end if;
  return jsonb_build_object('created',false,'id',c.customer_id,'source',c.source,'revision',c.revision,'noteId',c.note_id);
 end if;
 if (select count(*)>=60 from public.medar_crm_customer_commands where actor_id=p_actor and created_at>=clock_timestamp()-interval '1 hour')
 then return '{"error":"rate_limit"}'; end if;
 if p_operation='create' then
  if exists(select from public.medar_crm_manual_customers m where m.phone=p_phone
       and public.medar_contact_name_v1(m.name)=public.medar_contact_name_v1(p_name))
  then return '{"error":"duplicate"}'; end if;
  insert into public.medar_crm_manual_customers(name,phone) values(p_name,p_phone) returning id,revision into id_out,revision_out;
 elsif p_source='manual' then
  select m.revision into current_rev from public.medar_crm_manual_customers m where m.id=p_id for update;
  if not found then return '{"error":"not_found"}'; end if;
  if current_rev<>p_revision then return '{"error":"conflict"}'; end if;
  if p_operation='update' then
   if exists(select from public.medar_crm_manual_customers m where m.id<>p_id and m.phone=p_phone
        and public.medar_contact_name_v1(m.name)=public.medar_contact_name_v1(p_name))
   then return '{"error":"duplicate"}'; end if;
   update public.medar_crm_manual_customers set name=p_name,phone=p_phone,revision=revision+1,updated_at=clock_timestamp()
    where id=p_id and revision=p_revision returning id,revision into strict id_out,revision_out;
  else
   if (select count(*)>=500 from public.medar_crm_customer_notes where manual_id=p_id) then return '{"error":"rate_limit"}'; end if;
   update public.medar_crm_manual_customers set revision=revision+1,updated_at=clock_timestamp()
     where id=p_id and revision=p_revision returning id,revision into strict id_out,revision_out;
   insert into public.medar_crm_customer_notes(manual_id,body,author_id) values(p_id,p_note,p_actor) returning id into note_out;
  end if;
 else
  -- Exact anchor only. Alias orders, equal phone/different name, POS/card/inbox are never linked.
  if not exists(select from public.medar_crm_pickup_anchor_v1(p_id)) then return '{"error":"not_found"}'; end if;
  select v.revision into current_rev from public.medar_crm_pickup_customer_versions v where v.pickup_id=p_id for update;
  if coalesce(current_rev,1)<>p_revision then return '{"error":"conflict"}'; end if;
  if (select count(*)>=500 from public.medar_crm_customer_notes where pickup_id=p_id) then return '{"error":"rate_limit"}'; end if;
  insert into public.medar_crm_pickup_customer_versions(pickup_id,revision) values(p_id,p_revision+1)
   on conflict (pickup_id) do update set revision=excluded.revision where public.medar_crm_pickup_customer_versions.revision=p_revision
   returning pickup_id,revision into strict id_out,revision_out;
  insert into public.medar_crm_customer_notes(pickup_id,body,author_id) values(p_id,p_note,p_actor) returning id into note_out;
 end if;
 insert into public.medar_crm_customer_commands(request_id,actor_id,intent,source,customer_id,revision,note_id)
 values(p_request,p_actor,p_intent,p_source,id_out,revision_out,note_out);
 return jsonb_build_object('created',true,'id',id_out,'source',p_source,'revision',revision_out,'noteId',note_out);
end $$;
revoke all on function public.medar_crm_pickup_anchor_v1(uuid),public.medar_cod_crm_customers_ready_v1(),
 public.medar_cod_crm_customer_search_v1(text,text,bigint),public.medar_cod_crm_customer_detail_v1(text,uuid,bigint),
 public.medar_cod_crm_customer_write_v1(uuid,uuid,text,text,text,uuid,integer,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_crm_customers_ready_v1(),public.medar_cod_crm_customer_search_v1(text,text,bigint),
 public.medar_cod_crm_customer_detail_v1(text,uuid,bigint),
 public.medar_cod_crm_customer_write_v1(uuid,uuid,text,text,text,uuid,integer,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
