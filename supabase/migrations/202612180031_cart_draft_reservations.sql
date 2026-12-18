-- E-commerce sandbox only. Run after 028-030; SQL relies on 028-029, the hosted checkout UI uses 030. No physical inventory or customer data is changed.
begin;
create table public.medar_cart_drafts (
 token_hash text primary key check(token_hash ~ '^[a-f0-9]{64}$'),
 client_hash text not null check(client_hash ~ '^[a-f0-9]{64}$'),
 items jsonb not null,created_at timestamptz not null,expires_at timestamptz not null,
 state text not null default 'held' check(state in ('held','released','converted')),
 conversion_kind text check(conversion_kind in ('pickup','cod','card')),
 conversion_hash text check(conversion_hash ~ '^[a-f0-9]{64}$'),
 check(expires_at>created_at and expires_at<=created_at+interval '15 minutes'),
 check((state='converted')=(conversion_kind is not null and conversion_hash is not null)),
 unique(conversion_kind,conversion_hash)
);
create table public.medar_cart_draft_lines (
 token_hash text not null references public.medar_cart_drafts(token_hash),product_id text not null,
 quantity smallint not null check(quantity between 1 and 99),primary key(token_hash,product_id)
);
create index medar_cart_draft_client on public.medar_cart_drafts(client_hash,created_at desc);
create index medar_cart_draft_recent on public.medar_cart_drafts(created_at);
create index medar_cart_draft_line_product on public.medar_cart_draft_lines(product_id);
create unique index medar_cart_draft_held_client on public.medar_cart_drafts(client_hash) where state='held';
alter table public.medar_cart_drafts enable row level security;
alter table public.medar_cart_draft_lines enable row level security;
revoke all on public.medar_cart_drafts,public.medar_cart_draft_lines from public,anon,authenticated,service_role;

create function public.medar_sandbox_allocation_v1(p_id text,p_milli integer,p_time timestamptz)
returns table(available bigint,reserved bigint,issued bigint) language sql stable set search_path='' as $$
 with buckets as (
  select coalesce((select sum(l.quantity) from public.medar_cart_draft_lines l join public.medar_cart_drafts d using(token_hash)
                    where l.product_id=p_id and d.state='held' and d.expires_at>p_time),0)
        +coalesce((select sum(h.quantity) from public.medar_catalog_card_holds h where h.product_id=p_id and h.expires_at>p_time),0)
        +coalesce((select sum(h.quantity) from public.medar_catalog_test_holds h where h.product_id=p_id and h.expires_at>p_time),0)
        +coalesce((select sum(l.quantity) from public.medar_pickup_lines l join public.medar_pickup_orders o on o.id=l.order_id
                    where l.product_id=p_id and o.state in ('new','ready')),0) as r,
   coalesce((select sum(l.quantity) from public.medar_pickup_lines l join public.medar_pickup_orders o on o.id=l.order_id
             where l.product_id=p_id and o.state='issued'),0) as i
 )
 select greatest(0,coalesce(p_milli,0)/1000-r-i),r,i from buckets
$$;
create or replace function public.medar_pickup_units_v1(p_id text,p_milli integer) returns integer
language sql volatile set search_path='' as $$
 select available::int from public.medar_sandbox_allocation_v1(p_id,p_milli,clock_timestamp())
$$;
create function public.medar_cod_pickup_stock_v2() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('adjustments',coalesce(jsonb_agg(jsonb_build_object('productId',m.product_id,
 'availableUnits',s.available,'reservedUnits',s.reserved,'issuedUnits',s.issued) order by m.product_id),'[]'))
 from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id,
 lateral public.medar_sandbox_allocation_v1(m.product_id,m.stock_quantity_milli,statement_timestamp()) s
 where p.published and m.archived_at is null and (s.reserved>0 or s.issued>0)
$$;
create function public.medar_cod_draft_ready_v1() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.medar_payment_settings where id=1 and mode='sandbox')
 and exists(select from public.medar_store_settings where id=1 and (pickup or novaposhta or ukrposhta))
$$;

create function public.medar_draft_dto_v1(d public.medar_cart_drafts,p_time timestamptz) returns jsonb
language sql immutable set search_path='' as $$
 select jsonb_build_object('expiresAt',d.expires_at,'serverNow',p_time,'state',
 case when d.state='held' and d.expires_at<=p_time then 'expired' else d.state end)
$$;
create function public.medar_cod_draft_reserve_v1(p_hash text,p_client text,p_items jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz; deadline_at timestamptz; cart jsonb; d public.medar_cart_drafts; checked jsonb;
begin
 if p_hash is null or p_client is null or p_hash !~ '^[a-f0-9]{64}$' or p_client !~ '^[a-f0-9]{64}$'
 then return '{"error":"invalid"}'; end if;
 cart:=public.medar_test_cart(p_items); if cart?'error' then return cart; end if;
 p_items:=cart->'items';
 perform pg_advisory_xact_lock(686432110008);
 perform 1 from public.medar_payment_settings where id=1 and mode='sandbox' for share;
 if not found then return '{"error":"unavailable"}'; end if;
 t:=clock_timestamp();
 select * into d from public.medar_cart_drafts where token_hash=p_hash;
 if found then
  if d.client_hash<>p_client or d.items<>p_items or d.state<>'held' or d.expires_at<=t then return '{"error":"conflict"}'; end if;
  return public.medar_draft_dto_v1(d,t)||'{"created":false}';
 end if;
 -- Replacement and even release + re-reserve by the same browser inherit the earlier cutoff.
 select max(expires_at) into deadline_at from public.medar_cart_drafts where client_hash=p_client and expires_at>t;
 if (select count(*)>=120 or count(*) filter(where created_at>t-interval '1 minute')>=30
   or count(*) filter(where client_hash=p_client and created_at>t-interval '1 minute')>=12
   from public.medar_cart_drafts where created_at>t-interval '1 hour') then return '{"error":"rate_limit"}'; end if;
 if not exists(select from public.medar_cart_drafts where client_hash=p_client and state='held' and expires_at>t)
   and (select count(*)>=40 from public.medar_cart_drafts where state='held' and expires_at>t) then return '{"error":"rate_limit"}'; end if;
 begin
  update public.medar_cart_drafts set state='released' where client_hash=p_client and state='held';
  if exists(select from jsonb_array_elements(p_items) a(x) where not exists(select from public.medar_products p where p.id=x->>'productId' and p.published and p.price_kop between 1 and 1000000))
   then raise exception using errcode='P4131',message='unsupported_item'; end if;
  checked:=public.medar_sandbox_allocation_guard_v1(p_items);
  if checked?'error' then raise exception using errcode='P4131',message=checked->>'error'; end if;
  t:=clock_timestamp(); deadline_at:=coalesce(deadline_at,t+interval '15 minutes');
  if t>=deadline_at then raise exception using errcode='P4131',message='conflict'; end if;
  insert into public.medar_cart_drafts(token_hash,client_hash,items,created_at,expires_at)
  values(p_hash,p_client,p_items,t,deadline_at) returning * into d;
  insert into public.medar_cart_draft_lines
  select p_hash,x->>'productId',(x->>'quantity')::int from jsonb_array_elements(p_items) a(x);
  return public.medar_draft_dto_v1(d,t)||'{"created":true}';
 exception when sqlstate 'P4131' then return jsonb_build_object('error',sqlerrm);
 end;
end $$;
create function public.medar_cod_draft_status_v1(p_hash text) returns jsonb language sql volatile security definer set search_path='' as $$
 select public.medar_draft_dto_v1(d,clock_timestamp()) from public.medar_cart_drafts d where token_hash=p_hash
$$;
create function public.medar_cod_draft_release_v1(p_hash text) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d public.medar_cart_drafts; t timestamptz;
begin
 perform pg_advisory_xact_lock(686432110008); t:=clock_timestamp();
 select * into d from public.medar_cart_drafts where token_hash=p_hash;
 if not found then return null; end if;
 if d.state='held' and d.expires_at>t then
   update public.medar_cart_drafts set state='released' where token_hash=p_hash returning * into d;
 end if;
 return public.medar_draft_dto_v1(d,t);
end $$;
-- Caller holds allocation lock; on downstream failure the surrounding subtransaction
-- rolls back this state change. A converted lease replays only the original receipt.
create function public.medar_cart_draft_convert_v1(p_draft_hash text,p_items jsonb,p_kind text,p_hash text) returns jsonb
language plpgsql volatile set search_path='' as $$
declare d public.medar_cart_drafts; cart jsonb;
begin
 cart:=public.medar_test_cart(p_items); if cart?'error' then return cart; end if;
 select * into d from public.medar_cart_drafts where token_hash=p_draft_hash for update;
 if not found or d.items is distinct from cart->'items' then return '{"error":"conflict"}'; end if;
 if d.state='converted' and d.conversion_kind=p_kind and d.conversion_hash=p_hash then
  return jsonb_build_object('expiresAt',d.expires_at,'replay',true);
 end if;
 if d.state<>'held' or d.expires_at<=clock_timestamp()
  or exists(select from public.medar_cart_drafts where conversion_kind=p_kind and conversion_hash=p_hash)
 then return '{"error":"conflict"}'; end if;
 update public.medar_cart_drafts set state='converted',conversion_kind=p_kind,conversion_hash=p_hash where token_hash=p_draft_hash;
 return jsonb_build_object('expiresAt',d.expires_at,'replay',false);
end $$;

create function public.medar_cod_pickup_create_v2(p_hash text,p_request_hash text,p_items jsonb,p_name text,p_phone text,p_promo text,p_discount integer,p_draft_hash text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare checked jsonb; result jsonb; deadline_at timestamptz; replay boolean;
begin
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return '{"error":"invalid"}'; end if;

 perform pg_advisory_xact_lock(686432110008);
 begin
  checked:=public.medar_cart_draft_convert_v1(p_draft_hash,p_items,'pickup',p_hash);
  if checked?'error' then return checked; end if;
  replay:=(checked->>'replay')::boolean; deadline_at:=(checked->>'expiresAt')::timestamptz;
  if not replay and exists(select 1 from public.medar_pickup_orders where receipt_hash=p_hash) then
    raise exception using errcode='P4132',message='conflict';
  end if;
  result:=public.medar_cod_pickup_create_v1(p_hash,p_request_hash,p_items,p_name,p_phone,p_promo,p_discount);
  if result?'error' then raise exception using errcode='P4132',message=result->>'error'; end if;
  if not replay and clock_timestamp()>=deadline_at then raise exception using errcode='P4132',message='conflict'; end if;
  return result;
 exception when sqlstate 'P4132' then return jsonb_build_object('error',sqlerrm);
 end;
end $$;

create function public.medar_cod_order_v4(p_hash text,p_items jsonb,p_carrier text,p_details_hash text,p_shared boolean,p_promo text,p_discount integer,p_draft_hash text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare checked jsonb; result jsonb; deadline_at timestamptz; replay boolean;
begin
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return '{"error":"invalid"}'; end if;

 perform pg_advisory_xact_lock(686432110008);
 begin
  checked:=public.medar_cart_draft_convert_v1(p_draft_hash,p_items,'cod',p_hash);
  if checked?'error' then return checked; end if;
  replay:=(checked->>'replay')::boolean; deadline_at:=(checked->>'expiresAt')::timestamptz;
  if not replay and exists(select 1 from public.medar_cod_tests where token_hash=p_hash) then
    raise exception using errcode='P4132',message='conflict';
  end if;
  result:=public.medar_cod_order_v3(p_hash,p_items,p_carrier,p_details_hash,p_shared,p_promo,p_discount);
  if result?'error' then raise exception using errcode='P4132',message=result->>'error'; end if;
  if not replay and clock_timestamp()>=deadline_at then raise exception using errcode='P4132',message='conflict'; end if;
  if not replay then
   update public.medar_catalog_test_holds set expires_at=least(expires_at,deadline_at) where token_hash=p_hash;
  end if;
  return result;
 exception when sqlstate 'P4132' then return jsonb_build_object('error',sqlerrm);
 end;
end $$;

create function public.medar_card_catalog_reserve_v3(p_hash text,p_items jsonb,p_carrier text,p_details_hash text,p_code text,p_expected_discount integer,p_draft_hash text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare checked jsonb; result jsonb; deadline_at timestamptz; replay boolean;
begin
 if p_hash is null or p_hash !~ '^[a-f0-9]{64}$' then return '{"error":"invalid"}'; end if;
 perform pg_advisory_xact_lock(686432110006);
 perform pg_advisory_xact_lock(686432110008);
 begin
  checked:=public.medar_cart_draft_convert_v1(p_draft_hash,p_items,'card',p_hash);
  if checked?'error' then return checked; end if;
  replay:=(checked->>'replay')::boolean; deadline_at:=(checked->>'expiresAt')::timestamptz;
  if not replay and exists(select 1 from public.medar_card_tests where token_hash=p_hash) then
    raise exception using errcode='P4132',message='conflict';
  end if;
  result:=public.medar_card_catalog_reserve_v2(p_hash,p_items,p_carrier,p_details_hash,p_code,p_expected_discount);
  if result?'error' then raise exception using errcode='P4132',message=result->>'error'; end if;
  if not replay and clock_timestamp()>=deadline_at then raise exception using errcode='P4132',message='conflict'; end if;
  if result?'reference' then
   update public.medar_crm_card_windows set deadline=least(deadline,deadline_at) where reference=result->>'reference' returning deadline into strict deadline_at;
   update public.medar_catalog_card_holds set expires_at=least(expires_at,deadline_at) where reference=result->>'reference';
   result:=result||jsonb_build_object('deadline',deadline_at);
  end if;
  return result;
 exception when sqlstate 'P4132' then return jsonb_build_object('error',sqlerrm);
 end;
end $$;
revoke all on function public.medar_cod_pickup_stock_v2(),public.medar_cod_draft_ready_v1(),public.medar_cod_draft_reserve_v1(text,text,jsonb),public.medar_cod_draft_status_v1(text),public.medar_cod_draft_release_v1(text),public.medar_cod_pickup_create_v2(text,text,jsonb,text,text,text,integer,text),public.medar_cod_order_v4(text,jsonb,text,text,boolean,text,integer,text),public.medar_card_catalog_reserve_v3(text,jsonb,text,text,text,integer,text),public.medar_sandbox_allocation_v1(text,integer,timestamptz),public.medar_draft_dto_v1(public.medar_cart_drafts,timestamptz),public.medar_cart_draft_convert_v1(text,jsonb,text,text) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_pickup_stock_v2(),public.medar_cod_draft_ready_v1(),public.medar_cod_draft_reserve_v1(text,text,jsonb),public.medar_cod_draft_status_v1(text),public.medar_cod_draft_release_v1(text),public.medar_cod_pickup_create_v2(text,text,jsonb,text,text,text,integer,text),public.medar_cod_order_v4(text,jsonb,text,text,boolean,text,integer,text),public.medar_card_catalog_reserve_v3(text,jsonb,text,text,text,integer,text) to service_role;
notify pgrst,'reload schema';
commit;
