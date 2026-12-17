-- Requires 023 (owner-managed promo), 024 (card sandbox holds).
-- Add-only migration; no unvalidated guest data, contact PII, or fulfillment.
begin;
create table if not exists public.medar_cod_receipt_details (
 token_hash text primary key references public.medar_cod_tests(token_hash),
 details_hash text not null check(details_hash ~ '^[0-9a-f]{64}$'),
 shared boolean not null, promo_code text not null,
 subtotal_minor integer not null, discount_minor integer not null check(discount_minor>=0)
);
alter table public.medar_cod_receipt_details enable row level security;
revoke all on public.medar_cod_receipt_details from public,anon,authenticated,service_role;
create or replace function public.medar_cod_ready_v2() returns boolean
language sql stable security definer set search_path='' as $$
 select public.medar_cod_ready() and exists(select from public.medar_payment_settings where id=1 and mode='sandbox');
$$;
create or replace function public.medar_cod_catalog_ready_v2() returns boolean
language sql stable security definer set search_path='' as $$
 select public.medar_cod_catalog_ready_v1();
$$;
create or replace function public.medar_cod_order_v2(p_hash text,p_items jsonb,p_carrier text,p_details_hash text,
 p_shared boolean,p_promo text,p_discount integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
 d public.medar_cod_receipt_details; r public.medar_cod_tests;
 cart jsonb; result jsonb; discount integer; fee integer; checked_at timestamptz;
 code text:=upper(btrim(coalesce(p_promo,'')));
begin
 if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_details_hash is null or p_details_hash !~ '^[0-9a-f]{64}$'
 or p_shared is null or p_discount is null or p_discount not between 0 and 1000000
 or (code<>'' and code !~ '^[A-Z0-9_-]{3,32}$') then return '{"error":"invalid"}'; end if;
 cart:=public.medar_test_cart(p_items);
 if cart ? 'error' then return cart; end if;
 perform pg_advisory_xact_lock(686432110008);
 -- A sandbox that is off must not accept a new order or return a checkout replay.
 perform 1 from public.medar_payment_settings where id=1 and mode='sandbox' for share;
 if not found then return '{"error":"unavailable"}'; end if;
 select * into r from public.medar_cod_tests where token_hash=p_hash;
 if found then
   select * into d from public.medar_cod_receipt_details where token_hash=p_hash;
   if not found or d.details_hash<>p_details_hash or d.shared<>p_shared or d.promo_code<>code or d.discount_minor<>p_discount
     or r.items is distinct from (cart->'items') or r.carrier is distinct from p_carrier then return '{"error":"conflict"}'; end if;
   return '{"created":false,"status":"unpaid"}';
 end if;
 -- This subtransaction rolls back ALL provisional receipt/hold writes if another
 -- payment method has reserved stock, a coupon was changed, or a fee is invalid.
 begin
   if p_shared then result:=public.medar_cod_catalog_create_v1(p_hash,p_carrier,p_items);
   else result:=public.medar_cod_create(p_hash,p_carrier,p_items); end if;
   if result ? 'error' then return result; end if;
   select * into strict r from public.medar_cod_tests where token_hash=p_hash;
   checked_at:=clock_timestamp();
   if p_shared and exists(
     select from jsonb_array_elements(r.items) a(x)
     join public.medar_prom_catalog_products m on m.product_id=x->>'productId'
     where coalesce(m.stock_quantity_milli,0)/1000 <
         (select coalesce(sum(h.quantity),0) from public.medar_catalog_test_holds h where h.product_id=m.product_id and h.expires_at>checked_at)
       + (select coalesce(sum(h.quantity),0) from public.medar_catalog_card_holds h where h.product_id=m.product_id and h.expires_at>checked_at)
   ) then raise exception using errcode='P4101',message='insufficient_stock'; end if;
   discount:=public.medar_promo_discount_minor(code,r.subtotal_kop);
   if discount is null or discount<>p_discount then raise exception using errcode='P4102',message='invalid_promo'; end if;
   fee:=public.medar_test_delivery(p_carrier,r.subtotal_kop-discount);
   if fee is null then raise exception using errcode='P4103',message='unsupported_carrier'; end if;
   insert into public.medar_cod_receipt_details values(p_hash,p_details_hash,p_shared,code,r.subtotal_kop,discount);
   update public.medar_cod_tests set subtotal_kop=r.subtotal_kop-discount,delivery_kop=fee where token_hash=p_hash;
   return result;
 exception when sqlstate 'P4101' or sqlstate 'P4102' or sqlstate 'P4103' then
   return jsonb_build_object('error',sqlerrm);
 end;
end
$$;
revoke all on function public.medar_cod_ready_v2(),public.medar_cod_catalog_ready_v2(),
 public.medar_cod_order_v2(text,jsonb,text,text,boolean,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_ready_v2(),public.medar_cod_catalog_ready_v2(),
 public.medar_cod_order_v2(text,jsonb,text,text,boolean,text,integer) to service_role;
-- Compatibility path for any retained legacy basket. Validate the contact fingerprint
-- on replay without storing recipient data or treating old prices as shared stock.
create or replace function public.medar_card_legacy_reserve_v3(p_hash text,p_items jsonb,p_carrier text,p_details_hash text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare ref text; stored text; outcome jsonb;
begin
 if p_details_hash is null or p_details_hash !~ '^[0-9a-f]{64}$' then return '{"error":"invalid"}'; end if;
 perform 1 from public.medar_payment_settings where id=1 and mode='sandbox' for share;
 if not found then return '{"error":"unavailable"}'; end if;
 perform pg_advisory_xact_lock(686432110006);
 select reference into ref from public.medar_card_tests where token_hash=p_hash;
 if found then
   select details_hash into stored from public.medar_catalog_card_receipts where reference=ref;
   if stored is distinct from p_details_hash then return '{"error":"conflict"}'; end if;
 end if;
 outcome:=public.medar_card_reserve_v2(p_hash,p_items,p_carrier);
 if outcome ? 'reference' then
   insert into public.medar_catalog_card_receipts(reference,details_hash,promo_code,discount_minor,delivery_minor,subtotal_minor)
   select outcome->>'reference',p_details_hash,'',0,coalesce((select (line->>'priceKop')::int from jsonb_array_elements(outcome->'lines') line
     where line->>'name' in('Доставка · Нова пошта','Доставка · Укрпошта') limit 1),0),coalesce((public.medar_test_quote(p_items)->>'amountKop')::integer,0);
 end if;
 return outcome;
end $$;
revoke all on function public.medar_card_legacy_reserve_v3(text,jsonb,text,text) from public,anon,authenticated,service_role;
grant execute on function public.medar_card_legacy_reserve_v3(text,jsonb,text,text) to service_role;
notify pgrst,'reload schema';
commit;
