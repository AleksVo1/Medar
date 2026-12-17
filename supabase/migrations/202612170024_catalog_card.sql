-- Shared catalog sandbox: payment form stays on the test merchant's hosted site.
-- Do not store real contacts in sandbox receipts; only an opaque server HMAC,
-- the selected shipping method, snapshot and discount for retry consistency.
begin;
create table if not exists public.medar_catalog_card_receipts(
 reference text primary key references public.medar_card_tests(reference),
 details_hash text not null check(details_hash ~ '^[0-9a-f]{64}$'),
 promo_code text not null, discount_minor integer not null, delivery_minor integer not null,
 subtotal_minor integer not null
);
create table if not exists public.medar_catalog_card_holds(
 reference text not null references public.medar_card_tests(reference),
 product_id text not null, quantity integer not null check(quantity between 1 and 99),
 expires_at timestamptz not null, primary key(reference,product_id)
);
create index if not exists medar_catalog_card_holds_active on public.medar_catalog_card_holds(product_id,expires_at);
alter table public.medar_catalog_card_receipts enable row level security;
alter table public.medar_catalog_card_holds enable row level security;
revoke all on public.medar_catalog_card_receipts, public.medar_catalog_card_holds from public,anon,authenticated,service_role;

-- The existing webhook/status flow has already attested the terminal provider
-- status before it calls medar_card_move. Free the sandbox hold in that same
-- transaction. A timeout is NOT a rejection; ambiguous attempts keep their TTL.
create or replace function public.medar_release_terminal_card_hold() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.medar_catalog_card_holds set expires_at=clock_timestamp()
   where reference=new.reference and expires_at>clock_timestamp();
 return new;
end $$;
revoke all on function public.medar_release_terminal_card_hold() from public,anon,authenticated,service_role;
create or replace trigger medar_terminal_card_hold after update of state on public.medar_card_tests
 for each row when (new.state in ('failed','expired','reversed') and old.state is distinct from new.state)
 execute function public.medar_release_terminal_card_hold();

-- Readiness must work while mode is OFF, so an owner can enable sandbox.
-- The public API and atomic reserve BOTH separately check actual enabled mode.
create or replace function public.medar_card_catalog_ready_v1() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.medar_store_settings where id=1 and (pickup or novaposhta or ukrposhta))
 and exists(select from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
            where p.published and m.archived_at is null and m.stock_quantity_milli>=1000 and p.price_kop between 1 and 1000000);
$$;

create or replace function public.medar_card_catalog_reserve_v1(p_hash text,p_items jsonb,p_carrier text,p_details_hash text,
 p_code text,p_expected_discount integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
 cart jsonb; existing public.medar_card_tests; receipt public.medar_catalog_card_receipts; item jsonb; lines jsonb:='[]';
 invoice_lines jsonb; product public.medar_products; meta public.medar_prom_catalog_products; qty integer; held bigint;
 subtotal bigint:=0; delivery integer; discount integer:=0; total integer; ref text; t timestamptz;
 code text:=upper(btrim(coalesce(p_code,'')));
begin
 if p_hash is null or p_details_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_details_hash !~ '^[0-9a-f]{64}$'
 or length(code)>32 or p_expected_discount is null or p_expected_discount not between 0 and 1000000
 or p_carrier is null or p_carrier not in('novaposhta','ukrposhta','pickup') then return '{"error":"invalid"}'; end if;
 cart:=public.medar_test_cart(p_items);
 if cart ? 'error' then return cart; end if;
 p_items:=cart->'items';
 if exists(select from jsonb_array_elements(p_items) a(x) where x->'variantIndex'<>'0'::jsonb) then return '{"error":"unsupported_item"}'; end if;
 -- Common lock with legacy issuance for global card quota, and COD for shared stock.
 perform pg_advisory_xact_lock(686432110006);
 perform pg_advisory_xact_lock(686432110008);
 perform 1 from public.medar_payment_settings where id=1 and mode='sandbox' for share;
 if not found then return '{"error":"unavailable"}'; end if;
 t:=clock_timestamp();
 select * into existing from public.medar_card_tests where token_hash=p_hash;
 if found then
   select * into receipt from public.medar_catalog_card_receipts where reference=existing.reference;
   if not found or existing.items<>p_items or existing.carrier<>p_carrier or receipt.promo_code<>code
    or receipt.discount_minor<>p_expected_discount or receipt.details_hash<>p_details_hash then return '{"error":"conflict"}'; end if;
   if existing.created_at<=t-interval '1 hour' then return '{"error":"conflict"}'; end if;
   if existing.state='creating' then return '{"error":"pending"}'; end if;
   if existing.state<>'pending' then return '{"error":"conflict"}'; end if;
   return jsonb_build_object('url',existing.invoice_url);
 end if;
 perform 1 from public.medar_store_settings where id=1 and
  case p_carrier when 'pickup' then pickup when 'novaposhta' then novaposhta else ukrposhta end for share;
 if not found then return '{"error":"unsupported_carrier"}'; end if;
 if (select count(*)>=30 or count(*) filter(where created_at>t-interval '1 minute')>=6
   from public.medar_card_tests where created_at>t-interval '1 hour') then return '{"error":"rate_limit"}'; end if;
 for item in select value from jsonb_array_elements(p_items) loop
   qty:=(item->>'quantity')::integer;
   select * into meta from public.medar_prom_catalog_products where product_id=item->>'productId' and archived_at is null for share;
   if not found then return '{"error":"unsupported_item"}'; end if;
   select * into product from public.medar_products where id=meta.product_id and published for share;
   if not found or product.price_kop not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
   select coalesce(sum(q),0) into held from (
    select h.quantity q from public.medar_catalog_test_holds h where h.product_id=meta.product_id and h.expires_at>t
    union all
    select h.quantity from public.medar_catalog_card_holds h where h.product_id=meta.product_id and h.expires_at>t) h;
   if coalesce(meta.stock_quantity_milli,0)/1000-held<qty then return '{"error":"insufficient_stock"}'; end if;
   subtotal:=subtotal+qty::bigint*product.price_kop;
   lines:=lines||jsonb_build_array(jsonb_build_object('name',product.name,'quantity',qty,'priceKop',product.price_kop));
 end loop;
 if subtotal not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
 if code<>'' then discount:=public.medar_promo_discount_minor(code,subtotal::integer); end if;
 if discount is null or discount<0 or discount>=subtotal or discount<>p_expected_discount then return '{"error":"invalid_promo"}'; end if;
 delivery:=public.medar_test_delivery(p_carrier,subtotal::integer-discount);
 if delivery is null then return '{"error":"unsupported_carrier"}'; end if;
 total:=subtotal-discount+delivery;
 if total not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
 -- Single net invoice line: avoid rounding by unit and exposing internal promo codes/PII to gateway.
 invoice_lines:=jsonb_build_array(jsonb_build_object('name','Medar','quantity',1,'priceKop',total));
 insert into public.medar_card_tests(token_hash,items,lines,amount_kop,carrier)
 values(p_hash,p_items,lines,total,p_carrier) returning reference into ref;
 insert into public.medar_catalog_card_receipts values(ref,p_details_hash,code,discount,delivery,subtotal);
 insert into public.medar_catalog_card_holds(reference,product_id,quantity,expires_at)
  select ref,x->>'productId',(x->>'quantity')::integer,t+interval '1 hour' from jsonb_array_elements(p_items) a(x);
 return jsonb_build_object('reference',ref,'amountKop',total,'lines',invoice_lines);
end $$;
revoke all on function public.medar_card_catalog_ready_v1(), public.medar_card_catalog_reserve_v1(text,jsonb,text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.medar_card_catalog_ready_v1(), public.medar_card_catalog_reserve_v1(text,jsonb,text,text,text,integer) to service_role;
notify pgrst,'reload schema';
commit;
