-- LOCAL CANDIDATE ONLY. Migration history 036/040 must be audited before naming or applying.
-- Sandbox uses canonical catalog inventory, but generates no charge, fiscal receipt, or tax document.
begin;
create table public.medar_pos_receipts (
  id uuid primary key default gen_random_uuid(),
  sequence_no bigint generated always as identity unique check(sequence_no between 1 and 999999999999999),
  staff_id uuid not null,
  request_id uuid not null,
  request_items jsonb not null check(jsonb_typeof(request_items)='array' and jsonb_array_length(request_items) between 1 and 20),
  lines jsonb not null check(jsonb_typeof(lines)='array' and jsonb_array_length(lines)=jsonb_array_length(request_items)),
  payment_method text not null check(payment_method in ('cash','card')),
  total_minor integer not null check(total_minor between 1 and 1000000),
  created_at timestamptz not null default clock_timestamp(),
  unique(request_id)
);
create index medar_pos_receipts_staff_created on public.medar_pos_receipts(staff_id,created_at);
alter table public.medar_pos_receipts enable row level security;
revoke all on table public.medar_pos_receipts from public,anon,authenticated,service_role;
revoke all on sequence public.medar_pos_receipts_sequence_no_seq from public,anon,authenticated,service_role;

create function public.medar_pos_receipt_dto_v1(r public.medar_pos_receipts) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('id',r.id,'sequence',r.sequence_no,'number','POS-'||r.sequence_no,
   'createdAt',r.created_at,'mode','sandbox','paymentMethod',r.payment_method,
   'paymentState','manual_record','totalMinor',r.total_minor,'lines',r.lines)
$$;

create function public.medar_cod_pos_ready_v1() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.medar_payment_settings where id=1 and mode='sandbox')
$$;

-- Scoped to POS: without proven accounting, do not invent resolution for older or ambiguous holds.
create function public.medar_pos_holds_need_review_v1(p_id text,p_time timestamptz) returns boolean
language sql stable set search_path='' as $$
 select exists(select from public.medar_catalog_card_holds h join public.medar_card_tests c on c.reference=h.reference
  where h.product_id=p_id and h.expires_at<=p_time and c.state in ('paid','pending','creating'))
  or exists(select from public.medar_catalog_test_holds h where h.product_id=p_id and h.expires_at<=p_time)
$$;

create function public.medar_cod_pos_items_v1(p_before text) returns jsonb
language sql stable security definer set search_path='' as $$
 with roster as (
   select p.id,p.name,p.price_kop,m.stock_quantity_milli,m.sales_unit,m.revision
    from public.medar_products p join public.medar_prom_catalog_products m on m.product_id=p.id
    where p.published and m.archived_at is null and p.price_kop between 1 and 1000000
     and length(btrim(p.name)) between 1 and 4096 and (p_before is null or p.id collate "C">p_before collate "C")
     and p.id~'^(nuts-mix|prom-[0-9]{1,24})$' and public.medar_cod_pos_ready_v1()
    order by p.id collate "C" limit 51
 ), page as (select * from roster order by id collate "C" limit 50)
 select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('productId',p.id,'name',p.name,'salesUnit',p.sales_unit,
   'variantIndex',0,'unitPriceMinor',p.price_kop,'revision',p.revision,'availableUnits',
   case when p.stock_quantity_milli is null or (p.sales_unit='piece' and p.stock_quantity_milli%1000<>0)
        or p.revision>=2147483647 or public.medar_pos_holds_need_review_v1(p.id,statement_timestamp())
        then null else a.available end) order by p.id collate "C"),'[]'),
   'nextBefore',case when (select count(*) from roster)>50 then max(p.id collate "C") else null end)
  from page p cross join lateral public.medar_sandbox_allocation_v1(p.id,p.stock_quantity_milli,statement_timestamp()) a
$$;

create function public.medar_cod_pos_create_v1(p_request uuid,p_staff uuid,p_payment text,p_items jsonb,p_total int) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare r public.medar_pos_receipts; m public.medar_prom_catalog_products; p public.medar_products; x jsonb;
 t timestamptz; qty integer; snapshot jsonb:='[]'; total bigint:=0;
begin
 if p_request is null or p_request::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  or p_staff is null or p_payment is null or p_payment not in ('cash','card')
  or p_total is null or p_total not between 1 and 1000000 or p_items is null or jsonb_typeof(p_items)<>'array'
 then return '{"error":"invalid"}'; end if;
 if jsonb_array_length(p_items) not between 1 and 20 or exists(
   select 1 from jsonb_array_elements(p_items) a(x) where jsonb_typeof(a.x)<>'object'
 ) then return '{"error":"invalid"}'; end if;
 if exists(
   select 1 from jsonb_array_elements(p_items) a(x)
    where not(a.x ?& array['productId','variantIndex','quantity','salesUnit','expectedUnitPriceMinor'])
      or a.x-array['productId','variantIndex','quantity','salesUnit','expectedUnitPriceMinor']<>'{}'
      or jsonb_typeof(a.x->'productId')<>'string' or a.x->>'productId'!~'^(nuts-mix|prom-[0-9]{1,24})$'
      or a.x->'variantIndex'<>'0'::jsonb or jsonb_typeof(a.x->'quantity')<>'number' or a.x->>'quantity'!~'^[1-9][0-9]?$'
      or coalesce(a.x->>'salesUnit','') not in ('piece','kilogram','100g')
      or jsonb_typeof(a.x->'expectedUnitPriceMinor')<>'number' or a.x->>'expectedUnitPriceMinor'!~'^([1-9][0-9]{0,5}|1000000)$'
 ) or (select count(distinct a.x->>'productId') from jsonb_array_elements(p_items) a(x))<>jsonb_array_length(p_items)
 then return '{"error":"invalid"}'; end if;
 if (select sum((a.x->>'quantity')::int*(a.x->>'expectedUnitPriceMinor')::bigint)
    from jsonb_array_elements(p_items) a(x))<>p_total then return '{"error":"invalid"}'; end if;
 select jsonb_agg(a.x order by (a.x->>'productId') collate "C") into p_items from jsonb_array_elements(p_items) a(x);

 -- Acquire the existing allocation lock before inventory rows: pickup, COD, card, draft and POS can never sell the same last unit.
 perform pg_advisory_xact_lock(686432110008);
 select * into r from public.medar_pos_receipts where request_id=p_request;
 if found then
   if r.staff_id<>p_staff or r.request_items<>p_items or r.total_minor<>p_total or r.payment_method<>p_payment then return '{"error":"conflict"}'; end if;
   return jsonb_build_object('created',false,'receipt',public.medar_pos_receipt_dto_v1(r));
 end if;
 perform 1 from public.medar_payment_settings where id=1 and mode='sandbox' for share;
 if not found then return '{"error":"unavailable"}'; end if;
 t:=clock_timestamp();
 if (select count(*)>=30 from public.medar_pos_receipts where staff_id=p_staff and created_at>=t-interval '1 minute')
 then return '{"error":"rate_limit"}'; end if;
 -- Lock canonical metadata then product in deterministic SKU order, matching owner edits.
 -- Wait for all product validation before changing any row.
 for x in select value from jsonb_array_elements(p_items) loop
   select * into m from public.medar_prom_catalog_products where product_id=x->>'productId' and archived_at is null for update;
   if not found then return '{"error":"unsupported_item"}'; end if;
   select * into p from public.medar_products where id=m.product_id and published for share;
   if not found or p.price_kop not between 1 and 1000000 or p.name is null or length(btrim(p.name)) not between 1 and 4096
   then return '{"error":"unsupported_item"}'; end if;
   if m.sales_unit<>x->>'salesUnit' or p.price_kop<>(x->>'expectedUnitPriceMinor')::int
   then return '{"error":"price_changed"}'; end if;
   if m.stock_quantity_milli is null or (m.sales_unit='piece' and m.stock_quantity_milli%1000<>0) or m.revision>=2147483647
   then return '{"error":"inventory_review"}'; end if;
   -- 031 already accounts for live holds and 036's infinity. Durability of older committed
   -- records cannot be inferred from an expired hold; stop on this SKU instead of reclaiming it.
   t:=clock_timestamp();
   if public.medar_pos_holds_need_review_v1(m.product_id,t) then return '{"error":"inventory_review"}'; end if;
   qty:=(x->>'quantity')::int;
   if qty>(select available from public.medar_sandbox_allocation_v1(m.product_id,m.stock_quantity_milli,t))
   then return '{"error":"stock_changed"}'; end if;
   total:=total+qty::bigint*p.price_kop;
   snapshot:=snapshot||jsonb_build_array(jsonb_build_object('productId',p.id,'name',p.name,'quantity',qty,
      'variantIndex',0,'unitPriceMinor',p.price_kop,'salesUnit',m.sales_unit,'revision',m.revision+1));
 end loop;
 if total<>p_total then return '{"error":"price_changed"}'; end if;
 update public.medar_prom_catalog_products meta
    set stock_quantity_milli=meta.stock_quantity_milli-1000*(l.line->>'quantity')::int,
        revision=(l.line->>'revision')::int
    from jsonb_array_elements(snapshot) l(line) where meta.product_id=l.line->>'productId';
 insert into public.medar_pos_receipts(staff_id,request_id,payment_method,total_minor,request_items,lines)
 values(p_staff,p_request,p_payment,total,p_items,snapshot) returning * into r;
 return jsonb_build_object('created',true,'receipt',public.medar_pos_receipt_dto_v1(r));
end $$;

create function public.medar_cod_pos_list_v1(p_before bigint) returns jsonb
language sql stable security definer set search_path='' as $$
 with roster as (
   select r from public.medar_pos_receipts r where p_before is null or r.sequence_no<p_before order by r.sequence_no desc limit 51
 ), page as (select r from roster order by (r).sequence_no desc limit 50)
 select jsonb_build_object('receipts',coalesce(jsonb_agg(public.medar_pos_receipt_dto_v1(r) order by (r).sequence_no desc),'[]'),
   'nextBefore',case when (select count(*) from roster)>50 then min((r).sequence_no) else null end)
 from page
$$;

revoke all on function public.medar_pos_receipt_dto_v1(public.medar_pos_receipts),public.medar_cod_pos_ready_v1(),
 public.medar_pos_holds_need_review_v1(text,timestamptz),public.medar_cod_pos_items_v1(text),
 public.medar_cod_pos_create_v1(uuid,uuid,text,jsonb,integer),public.medar_cod_pos_list_v1(bigint) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_pos_ready_v1(),public.medar_cod_pos_items_v1(text),public.medar_cod_pos_create_v1(uuid,uuid,text,jsonb,integer),
 public.medar_cod_pos_list_v1(bigint) to service_role;
notify pgrst,'reload schema';
commit;
