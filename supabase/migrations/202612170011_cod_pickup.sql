-- Extend the existing guest sandbox orders to pickup and the shared test catalog.
-- Requires 008 (COD records), 009 (test catalog) and their dependencies.
-- Replace validation constraints only. No existing order or product is deleted.
begin;
alter table public.medar_cod_tests
  drop constraint if exists medar_cod_tests_carrier_check,
  drop constraint if exists medar_cod_tests_delivery_kop_check,
  add constraint medar_cod_tests_carrier_check
    check (carrier in ('novaposhta','ukrposhta','pickup')),
  add constraint medar_cod_tests_delivery_kop_check
    check (delivery_kop = case when carrier = 'pickup' or subtotal_kop >= 110000 then 0
      when carrier = 'novaposhta' then 7000 else 4500 end);

create or replace function public.medar_cod_ready() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select from public.medar_store_settings where id = 1 and (novaposhta or ukrposhta or pickup))
     and exists (
       select from public.medar_test_prices s left join public.medar_products p on p.id = s.product_id
        where p.id is null or (p.sku = s.sku and p.published and p.name !~ '[;[:cntrl:]]'
          and (s.variant_index <> 0 or p.price_kop between 1 and 1000000))
     );
$$;

create or replace function public.medar_cod_create(p_hash text,p_carrier text,p_items jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  existing public.medar_cod_tests;
  cart jsonb;
  quote_data jsonb;
  lines_snapshot jsonb;
  subtotal integer;
  delivery integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_carrier is null
     or p_carrier not in ('novaposhta','ukrposhta','pickup') then return '{"error":"invalid"}'; end if;
  cart := public.medar_test_cart(p_items);
  if cart ? 'error' then return cart; end if;

  -- Serialize quota and idempotency checks. An existing receipt does not
  -- change when its carrier is disabled or the prices are changed.
  perform pg_advisory_xact_lock(686432110008);
  select * into existing from public.medar_cod_tests where token_hash = p_hash;
  if found then
    -- 008 accepted one variant per product. Canonicalize those old baskets
    -- as well, without changing their recorded items, prices or carrier.
    if (public.medar_test_cart(existing.items)->'items') is distinct from (cart->'items')
       or existing.carrier <> p_carrier then return '{"error":"conflict"}'; end if;
    return '{"created":false,"status":"unpaid"}';
  end if;
  if (select count(*) >= 30 or count(*) filter (where created_at > now()-interval '1 minute') >= 6
      from public.medar_cod_tests where created_at > now()-interval '1 hour')
    then return '{"error":"rate_limit"}'; end if;
  quote_data := public.medar_test_quote(cart->'items');
  if quote_data ? 'error' then return quote_data; end if;
  subtotal := (quote_data->>'amountKop')::integer;
  -- Keep an auditable immutable price snapshot for each exact package/SKU.
  select jsonb_agg(item || jsonb_build_object('priceKop',line->'priceKop') order by idx)
    into lines_snapshot
    from jsonb_array_elements(quote_data->'items') with ordinality a(item,idx)
    join jsonb_array_elements(quote_data->'lines') with ordinality b(line,line_idx) on idx = line_idx;

  -- 70/45 UAH are storefront estimates, not courier quotes; pickup is free.
  delivery := public.medar_test_delivery(p_carrier,subtotal);
  if delivery is null then return '{"error":"unsupported_carrier"}'; end if;
  insert into public.medar_cod_tests (token_hash,carrier,items,lines,subtotal_kop,delivery_kop)
    values (p_hash,p_carrier,cart->'items',lines_snapshot,subtotal,delivery);
  return '{"created":true,"status":"unpaid"}';
end
$$;

revoke all on function public.medar_cod_ready(), public.medar_cod_create(text,text,jsonb) from public, anon, authenticated;
grant execute on function public.medar_cod_ready(), public.medar_cod_create(text,text,jsonb) to service_role;
commit;
