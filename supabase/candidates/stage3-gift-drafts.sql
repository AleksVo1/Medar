-- LOCAL CANDIDATE ONLY; migration ledger and 036/042 state must be verified before assigning a migration or deploying.
-- Draft recipes only. No stock, holds, checkout, public products, financial/cost fields, or existing BOM writes.
begin;
create table public.medar_gift_drafts (
 id uuid primary key default gen_random_uuid(),
 sequence_no bigint generated always as identity unique check(sequence_no between 1 and 999999999999999),
 name text not null check(length(name) between 2 and 120 and length(btrim(name))>=2 and name !~ '[[:cntrl:]]'),
 components jsonb not null check(jsonb_typeof(components)='array' and jsonb_array_length(components) between 1 and 20),
 revision integer not null default 1 check(revision>0),
 updated_at timestamptz not null default clock_timestamp(), updated_by uuid not null
);
create table public.medar_gift_draft_commands (
 request_id uuid primary key, staff_id uuid not null, intent text not null check(intent~'^[0-9a-f]{64}$'),
 draft_id uuid not null references public.medar_gift_drafts(id),
 revision integer not null check(revision>0), created_at timestamptz not null default clock_timestamp()
);
create index medar_gift_command_recent on public.medar_gift_draft_commands(staff_id,created_at);
alter table public.medar_gift_drafts enable row level security;
alter table public.medar_gift_draft_commands enable row level security;
revoke all on table public.medar_gift_drafts,public.medar_gift_draft_commands from public,anon,authenticated,service_role;
revoke all on sequence public.medar_gift_drafts_sequence_no_seq from public,anon,authenticated,service_role;

-- Effective, whole declared sales units from the same 031 accounting model used by checkout.
-- Saved drafts never add their own holds. 036-compatible permanent holds are already counted.
-- If past committed/ambiguous holds are no longer counted by 031, do not infer that stock is reclaimed.
create function public.medar_gift_component_availability_v1(p_id text,p_unit text,p_time timestamptz) returns bigint
language sql stable set search_path='' as $$
 select case
  when not p.published or m.archived_at is not null or m.sales_unit<>p_unit or p.price_kop not between 1 and 1000000
   or m.stock_quantity_milli is null or (m.sales_unit='piece' and m.stock_quantity_milli%1000<>0)
   or exists(select from public.medar_catalog_test_holds h where h.product_id=p_id and h.expires_at<=p_time)
   or exists(select from public.medar_catalog_card_holds h join public.medar_card_tests c on c.reference=h.reference
      where h.product_id=p_id and h.expires_at<=p_time and c.state in('creating','pending','paid'))
   then null else a.available end
 from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
 cross join lateral public.medar_sandbox_allocation_v1(m.product_id,m.stock_quantity_milli,p_time) a
 where m.product_id=p_id
$$;

create function public.medar_gift_projection_v1(p_lines jsonb,p_time timestamptz)
returns table(components jsonb,capacity bigint) language sql stable set search_path='' as $$
 with lines as materialized (
  select x,public.medar_gift_component_availability_v1(x->>'productId',x->>'salesUnit',p_time) as units
  from jsonb_array_elements(p_lines) a(x)
 ), caps as (
  select x,units,units/(x->>'quantity')::integer as kits from lines
 )
 select jsonb_agg(x||jsonb_build_object('availableUnits',units) order by (x->>'productId') collate "C"),
  case when min(kits)=0 then 0 when count(*) filter(where kits is null)>0 then null else min(kits) end
 from caps
$$;

create function public.medar_cod_gift_draft_ready_v1() returns boolean
language sql stable security definer set search_path='' as $$ select true $$;

create function public.medar_cod_gift_draft_list_v1(p_before bigint) returns jsonb
language sql stable security definer set search_path='' as $$
 with page as materialized (
  select * from public.medar_gift_drafts where p_before is null or sequence_no<p_before order by sequence_no desc limit 26
 ), shown as (select * from page order by sequence_no desc limit 25)
 select jsonb_build_object('recipes',coalesce(jsonb_agg(jsonb_build_object(
  'id',s.id,'name',s.name,'revision',s.revision,'sequence',s.sequence_no,'updatedAt',s.updated_at,'capacity',a.capacity)
  order by s.sequence_no desc),'[]'),'nextBefore',case when (select count(*) from page)>25 then min(s.sequence_no) end)
 from shown s cross join lateral public.medar_gift_projection_v1(s.components,statement_timestamp()) a
$$;
create function public.medar_cod_gift_draft_get_v1(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce((select jsonb_build_object('recipe',jsonb_build_object(
   'id',d.id,'name',d.name,'revision',d.revision,'sequence',d.sequence_no,'updatedAt',d.updated_at,
   'capacity',a.capacity,'components',a.components)) from public.medar_gift_drafts d
 cross join lateral public.medar_gift_projection_v1(d.components,statement_timestamp()) a where d.id=p_id),
 '{"error":"not_found"}'::jsonb)
$$;

create function public.medar_cod_gift_draft_skus_v1(p_before text,p_query text) returns jsonb
language sql stable security definer set search_path='' as $$
 with page as materialized (
  select p.id,p.name,m.sales_unit
  from public.medar_products p join public.medar_prom_catalog_products m on m.product_id=p.id
   where p.published and m.archived_at is null and p.price_kop between 1 and 1000000
   and p.id~'^(nuts-mix|prom-[0-9]{1,24})$' and (p_before is null or p.id collate "C">p_before collate "C")
   and p_query is not null and length(p_query) between 0 and 120 and p_query !~ '[[:cntrl:]]'
   and (p_query='' or (length(p_query)>=2 and (
    strpos(public.medar_contact_name_v1(p.name),public.medar_contact_name_v1(p_query))>0
    or strpos(public.medar_contact_name_v1(p.sku),public.medar_contact_name_v1(p_query))>0
    or strpos(public.medar_contact_name_v1(p.id),public.medar_contact_name_v1(p_query))>0)))
   order by p.id collate "C" limit 51
 ), shown as (select * from page order by id collate "C" limit 50)
 select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('productId',id,'name',btrim(name),'salesUnit',sales_unit,
   'availableUnits',public.medar_gift_component_availability_v1(id,sales_unit,statement_timestamp()))
   order by id collate "C"),'[]'),
  'nextBefore',case when (select count(*) from page)>50 then max(id collate "C") end) from shown
$$;

create function public.medar_cod_gift_draft_save_v1(p_request uuid,p_staff uuid,p_intent text,p_id uuid,p_revision integer,p_name text,p_components jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare cmd public.medar_gift_draft_commands; d public.medar_gift_drafts;
 line jsonb; result_lines jsonb:='[]'; retained jsonb; product_name text;
begin
 if p_request is null or p_request::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or p_staff is null or p_intent is null or p_intent !~ '^[a-f0-9]{64}$'
  or (p_id is null)<>(p_revision is null) or (p_revision is not null and p_revision not between 1 and 2147483646)
  or p_name is null or length(p_name) not between 2 and 120 or length(btrim(p_name))<2 or p_name ~ '[[:cntrl:]]'
  or p_components is null or jsonb_typeof(p_components)<>'array'
 then return '{"error":"invalid"}'; end if;
 if jsonb_array_length(p_components) not between 1 and 20 or exists(select from jsonb_array_elements(p_components) a(x) where jsonb_typeof(x)<>'object')
 then return '{"error":"invalid"}'; end if;
 if exists(select from jsonb_array_elements(p_components) a(x)
  where not(x ?& array['productId','salesUnit','quantity']) or x-array['productId','salesUnit','quantity']<>'{}'
     or jsonb_typeof(x->'productId')<>'string' or x->>'productId'!~'^(nuts-mix|prom-[0-9]{1,24})$'
     or coalesce(x->>'salesUnit','') not in('piece','kilogram','100g')
     or jsonb_typeof(x->'quantity')<>'number' or x->>'quantity'!~'^[1-9][0-9]?$')
 or (select count(distinct x->>'productId') from jsonb_array_elements(p_components) a(x))<>jsonb_array_length(p_components)
 then return '{"error":"invalid"}'; end if;
 -- Only drafts serialize with each other. A recipe edit does not change qty, stock, reservation or checkout state.
 perform pg_advisory_xact_lock(686432110142);
 select * into cmd from public.medar_gift_draft_commands where request_id=p_request;
 if found then
  if cmd.staff_id<>p_staff or cmd.intent<>p_intent then return '{"error":"conflict"}'; end if;
  return jsonb_build_object('created',false,'id',cmd.draft_id,'revision',cmd.revision);
 end if;
 if (select count(*)>=60 from public.medar_gift_draft_commands where staff_id=p_staff and created_at>=clock_timestamp()-interval '1 hour')
 then return '{"error":"rate_limit"}'; end if;
 if p_id is not null then
  select * into d from public.medar_gift_drafts where id=p_id for update;
  if not found then return '{"error":"not_found"}'; end if;
  if d.revision<>p_revision then return '{"error":"conflict"}'; end if;
 end if;

 for line in select x from jsonb_array_elements(p_components) a(x) order by (x->>'productId') collate "C" loop
  -- Metadata then product: same order as explicit product editor, and no stock writes after.
  perform 1 from public.medar_prom_catalog_products where product_id=line->>'productId' and archived_at is null
    and sales_unit=line->>'salesUnit' for share;
  product_name:=null;
  if found then
   select btrim(name) into product_name from public.medar_products where id=line->>'productId'
     and published and price_kop between 1 and 1000000 for share;
  end if;
  if product_name is null then
   -- A previously valid ingredient may remain exactly unchanged or be explicitly removed. Never infer a substitute.
   select x into retained from jsonb_array_elements(coalesce(d.components,'[]')) a(x) where x-'name'=line;
   if not found then return '{"error":"unsupported_item"}'; end if;
   result_lines:=result_lines||jsonb_build_array(retained);
  else
   result_lines:=result_lines||jsonb_build_array(line||jsonb_build_object('name',product_name));
  end if;
 end loop;
 if p_id is null then
  insert into public.medar_gift_drafts(name,components,updated_by) values(p_name,result_lines,p_staff) returning * into d;
 else
  update public.medar_gift_drafts set name=p_name,components=result_lines,revision=revision+1,
   updated_at=clock_timestamp(),updated_by=p_staff where id=p_id and revision=p_revision returning * into strict d;
 end if;
 insert into public.medar_gift_draft_commands(request_id,staff_id,intent,draft_id,revision)
  values(p_request,p_staff,p_intent,d.id,d.revision);
 return jsonb_build_object('created',true,'id',d.id,'revision',d.revision);
end $$;

revoke all on function public.medar_gift_component_availability_v1(text,text,timestamptz),
 public.medar_gift_projection_v1(jsonb,timestamptz),public.medar_cod_gift_draft_ready_v1(),public.medar_cod_gift_draft_list_v1(bigint),
 public.medar_cod_gift_draft_get_v1(uuid),public.medar_cod_gift_draft_skus_v1(text,text),
 public.medar_cod_gift_draft_save_v1(uuid,uuid,text,uuid,integer,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_gift_draft_ready_v1(),public.medar_cod_gift_draft_list_v1(bigint),
 public.medar_cod_gift_draft_get_v1(uuid),public.medar_cod_gift_draft_skus_v1(text,text),
 public.medar_cod_gift_draft_save_v1(uuid,uuid,text,uuid,integer,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
