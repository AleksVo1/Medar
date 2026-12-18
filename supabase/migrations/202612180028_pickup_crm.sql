-- Medar standalone store. Requires catalog, sandbox checkout and promo migrations through 027.
-- Additive: no migration of browser orders, no mutation of physical stock or legacy holds.
begin;
create table public.medar_pickup_orders (
 id uuid primary key default gen_random_uuid(), sequence_no bigint generated always as identity unique,
 receipt_hash text unique not null check(receipt_hash ~ '^[a-f0-9]{64}$'),
 request_hash text not null check(request_hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp(), state text not null default 'new'
  check(state in ('new','ready','issued','cancelled')), revision integer not null default 1 check(revision>0),
 mode text not null default 'sandbox' check(mode='sandbox'), payment_state text not null default 'unpaid' check(payment_state='unpaid'),
 recipient_name text not null check(length(recipient_name) between 2 and 120),
 phone text not null check(phone ~ '^[+]380[0-9]{9}$'),
 subtotal_minor integer not null check(subtotal_minor between 1 and 1000000),
 discount_minor integer not null check(discount_minor>=0 and discount_minor<subtotal_minor)
);
create table public.medar_pickup_lines (
 order_id uuid not null references public.medar_pickup_orders, product_id text not null,
 name text not null, quantity smallint not null check(quantity between 1 and 99),
 unit_price_minor integer not null check(unit_price_minor>0), cost_minor integer,
 sales_unit text not null check(sales_unit in('piece','kilogram','100g')), primary key(order_id,product_id)
);
create index medar_pickup_lines_product on public.medar_pickup_lines(product_id);
create index medar_pickup_created on public.medar_pickup_orders(created_at);
create table public.medar_pickup_events (
 order_id uuid not null references public.medar_pickup_orders,revision integer not null,
 kind text not null check(kind in ('created','ready','issued','cancelled')),
 at timestamptz not null default clock_timestamp(),staff_id uuid,primary key(order_id,revision)
);
alter table public.medar_pickup_orders enable row level security;
alter table public.medar_pickup_lines enable row level security;
alter table public.medar_pickup_events enable row level security;
revoke all on public.medar_pickup_orders,public.medar_pickup_lines,public.medar_pickup_events from public,anon,authenticated,service_role;
revoke all on sequence public.medar_pickup_orders_sequence_no_seq from public,anon,authenticated,service_role;

create function public.medar_cod_pickup_ready_v1() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.medar_payment_settings where id=1 and mode='sandbox')
 and exists(select from public.medar_store_settings where id=1 and pickup)
$$;

-- Sandbox overlay. New/ready reserve; issued is an irreversible simulated stock debit.
-- Cancelled contributes neither. Actual warehouse/public catalog never read this ledger.
create function public.medar_pickup_units_v1(p_id text,p_milli integer) returns integer
language sql stable set search_path='' as $$
 select greatest(0,coalesce(p_milli,0)/1000
  - coalesce((select sum(l.quantity) from public.medar_pickup_lines l join public.medar_pickup_orders o on o.id=l.order_id where l.product_id=p_id and o.state in('new','ready','issued')),0)
  - coalesce((select sum(h.quantity) from public.medar_catalog_card_holds h where h.product_id=p_id and h.expires_at>statement_timestamp()),0)
  - coalesce((select sum(h.quantity) from public.medar_catalog_test_holds h where h.product_id=p_id and h.expires_at>statement_timestamp()),0))::integer
$$;
create function public.medar_cod_pickup_stock_v1() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('adjustments',coalesce(jsonb_agg(jsonb_build_object('productId',m.product_id,'availableUnits',public.medar_pickup_units_v1(m.product_id,m.stock_quantity_milli)) order by m.product_id),'[]'))
 from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
 where public.medar_cod_pickup_ready_v1() and p.published and m.archived_at is null and (
  exists(select from public.medar_pickup_lines l where l.product_id=m.product_id) or
  exists(select from public.medar_catalog_card_holds h where h.product_id=m.product_id and h.expires_at>statement_timestamp()) or
  exists(select from public.medar_catalog_test_holds h where h.product_id=m.product_id and h.expires_at>statement_timestamp()))
$$;

create function public.medar_cod_pickup_create_v1(p_hash text,p_request_hash text,p_items jsonb,p_name text,p_phone text,p_promo text,p_discount integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare cart jsonb; x jsonb; m public.medar_prom_catalog_products; p public.medar_products; o public.medar_pickup_orders; snapshot jsonb:='[]'; subtotal bigint:=0; discount integer; qty integer;
begin
 if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
 or p_name is null or length(p_name) not between 2 and 120 or p_name ~ '[<>[:cntrl:]]'
 or p_phone is null or p_phone !~ '^[+]380[0-9]{9}$' or p_discount is null or p_discount not between 0 and 1000000
 or (p_promo is not null and p_promo !~ '^[A-Z0-9_-]{3,32}$') then return '{"error":"invalid"}'; end if;
 cart:=public.medar_test_cart(p_items); if cart ? 'error' then return cart; end if;
 -- Same lock as the existing sandbox COD receipt/quota path. Never call that creator: it takes its own hold.
 perform pg_advisory_xact_lock(686432110008);
 perform 1 from public.medar_payment_settings where id=1 and mode='sandbox' for share;
 if not found then return '{"error":"unavailable"}'; end if;
 perform 1 from public.medar_store_settings where id=1 and pickup for share;
 if not found then return '{"error":"unsupported_carrier"}'; end if;
 select * into o from public.medar_pickup_orders where receipt_hash=p_hash;
 if found then
  if o.request_hash<>p_request_hash then return '{"error":"conflict"}'; end if;
  return jsonb_build_object('created',false,'status','unpaid','orderNumber','M-'||o.sequence_no);
 end if;
 if exists(select from public.medar_cod_tests where token_hash=p_hash) then return '{"error":"conflict"}'; end if;
 if (select count(*)>=30 or count(*) filter(where phone=p_phone and state='new')>=3 or count(*) filter(where created_at>clock_timestamp()-interval '1 minute')>=6
    from public.medar_pickup_orders where created_at>clock_timestamp()-interval '1 hour') then return '{"error":"rate_limit"}'; end if;
 for x in select value from jsonb_array_elements(cart->'items') loop
  if x->>'variantIndex'<>'0' then return '{"error":"unsupported_item"}'; end if;
  select * into m from public.medar_prom_catalog_products where product_id=x->>'productId' and archived_at is null for share;
  if not found then return '{"error":"unsupported_item"}'; end if;
  select * into p from public.medar_products where id=m.product_id and published for share;
  if not found or p.price_kop not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
  qty:=(x->>'quantity')::int;
  if qty>public.medar_pickup_units_v1(m.product_id,m.stock_quantity_milli) then return '{"error":"insufficient_stock"}'; end if;
  subtotal:=subtotal+qty::bigint*p.price_kop;
  snapshot:=snapshot||jsonb_build_array(jsonb_build_object('id',p.id,'name',p.name,'qty',qty,'price',p.price_kop,'cost',m.purchase_cost_minor,'unit',m.sales_unit));
 end loop;
 if subtotal not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
 discount:=public.medar_promo_discount_minor(p_promo,subtotal::int);
 if discount is null or discount<>p_discount then return '{"error":"invalid_promo"}'; end if;
 insert into public.medar_pickup_orders(receipt_hash,request_hash,recipient_name,phone,subtotal_minor,discount_minor)
 values(p_hash,p_request_hash,p_name,p_phone,subtotal,discount) returning * into o;
 insert into public.medar_pickup_lines
 select o.id,line->>'id',line->>'name',(line->>'qty')::int,(line->>'price')::int,(line->>'cost')::int,line->>'unit' from jsonb_array_elements(snapshot) a(line);
 insert into public.medar_pickup_events(order_id,revision,kind) values(o.id,1,'created');
 return jsonb_build_object('created',true,'status','unpaid','orderNumber','M-'||o.sequence_no);
end $$;

create function public.medar_pickup_staff_dto_v1(o public.medar_pickup_orders) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',o.id,'number','M-'||o.sequence_no,'sequence',o.sequence_no,'createdAt',o.created_at,
 'state',o.state,'paymentState',o.payment_state,'mode',o.mode,'recipient',jsonb_build_object('name',o.recipient_name,'phone',o.phone),
 'lines',(select jsonb_agg(jsonb_build_object('productId',l.product_id,'name',l.name,'quantity',l.quantity,
 'unitPriceMinor',l.unit_price_minor,'salesUnit',l.sales_unit) order by l.product_id) from public.medar_pickup_lines l where l.order_id=o.id),
 'subtotalMinor',o.subtotal_minor,'discountMinor',o.discount_minor,'totalMinor',o.subtotal_minor-o.discount_minor,
 'revision',o.revision,'events',(select jsonb_agg(jsonb_build_object('type',e.kind,'at',e.at) order by e.revision) from public.medar_pickup_events e where e.order_id=o.id))
$$;
create function public.medar_cod_pickup_list_v1(p_before bigint) returns jsonb language sql stable security definer set search_path='' as $$
 with page as (select o from public.medar_pickup_orders o where p_before is null or o.sequence_no<p_before order by o.sequence_no desc limit 51),
 shown as (select o from page order by (o).sequence_no desc limit 50)
 select jsonb_build_object('orders',coalesce(jsonb_agg(public.medar_pickup_staff_dto_v1(o) order by (o).sequence_no desc),'[]'),
 'nextBefore',case when (select count(*) from page)>50 then min((o).sequence_no) end) from shown
$$;
create function public.medar_cod_pickup_transition_v1(p_id uuid,p_revision integer,p_action text,p_staff uuid) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare o public.medar_pickup_orders; target text;
begin
 target:=case p_action when 'ready' then 'ready' when 'issue' then 'issued' when 'cancel' then 'cancelled' end;
 if target is null or p_staff is null or p_revision is null or p_revision<1 then return '{"error":"invalid"}'; end if;
 perform pg_advisory_xact_lock(686432110008);
 select * into o from public.medar_pickup_orders where id=p_id for update;
 if not found then return '{"error":"not_found"}'; end if;
 if o.state=target and o.revision=p_revision+1::bigint then return jsonb_build_object('order',public.medar_pickup_staff_dto_v1(o)); end if;
 if p_revision<>o.revision or not ((o.state='new' and target in ('ready','cancelled')) or (o.state='ready' and target in ('issued','cancelled')))
 then return '{"error":"conflict"}'; end if;
 update public.medar_pickup_orders set state=target,revision=revision+1 where id=p_id returning * into o;
 insert into public.medar_pickup_events(order_id,revision,kind,staff_id) values(o.id,o.revision,target,p_staff);
 return jsonb_build_object('order',public.medar_pickup_staff_dto_v1(o));
end $$;
create or replace function public.medar_cod_status(p_hash text) returns text language sql stable security definer set search_path='' as $$
 select coalesce((select payment_state from public.medar_pickup_orders where receipt_hash=p_hash),
                 (select status from public.medar_cod_tests where token_hash=p_hash));
$$;
revoke all on function public.medar_cod_pickup_ready_v1(),public.medar_pickup_units_v1(text,integer),
 public.medar_cod_pickup_stock_v1(),public.medar_cod_pickup_create_v1(text,text,jsonb,text,text,text,integer),
 public.medar_pickup_staff_dto_v1(public.medar_pickup_orders),public.medar_cod_pickup_list_v1(bigint),
 public.medar_cod_pickup_transition_v1(uuid,integer,text,uuid),public.medar_cod_status(text) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_pickup_ready_v1(),public.medar_cod_pickup_stock_v1(),
 public.medar_cod_pickup_create_v1(text,text,jsonb,text,text,text,integer),public.medar_cod_pickup_list_v1(bigint),
 public.medar_cod_pickup_transition_v1(uuid,integer,text,uuid),public.medar_cod_status(text) to service_role;
notify pgrst,'reload schema';
commit;
