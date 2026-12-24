-- Server-authoritative fixed gift set (bundle) discounts.
-- Automatically detects complete published gift sets from medar_store_settings.gift_sets
-- inside validated cart lines and returns the discount in minor units (kopecks).
begin;

create or replace function public.medar_gift_sets_discount_minor(
  p_items jsonb,
  p_subtotal integer
) returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_sets jsonb;
  v_rem jsonb := '{}'::jsonb;
  v_prices jsonb := '{}'::jsonb;
  v_item jsonb;
  v_set jsonb;
  v_comp jsonb;
  v_pid text;
  v_qty integer;
  v_price integer;
  v_need integer;
  v_have integer;
  v_set_retail bigint;
  v_set_price integer;
  v_possible boolean;
  v_total_discount bigint := 0;
  v_loops integer;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or p_subtotal is null or p_subtotal <= 1 then
    return 0;
  end if;

  select coalesce(gift_sets, '[]'::jsonb)
    into v_sets
  from public.medar_store_settings
  where id = 1;

  if v_sets is null or jsonb_typeof(v_sets) <> 'array' or jsonb_array_length(v_sets) = 0 then
    return 0;
  end if;

  -- Aggregate remaining quantities and unit prices (in kopecks) from validated cart snapshot.
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_pid := coalesce(v_item->>'id', v_item->>'productId');
    v_qty := coalesce((v_item->>'qty')::int, (v_item->>'quantity')::int, 0);
    v_price := coalesce((v_item->>'price')::int, (v_item->>'unitPriceMinor')::int, 0);
    if v_pid is not null and v_qty > 0 and v_price >= 0 then
      v_rem := jsonb_set(v_rem, array[v_pid], to_jsonb(coalesce((v_rem->>v_pid)::int, 0) + v_qty));
      v_prices := jsonb_set(v_prices, array[v_pid], to_jsonb(v_price));
    end if;
  end loop;

  -- Apply each published gift set greedily as many times as all components fit in remaining qty.
  for v_set in select value from jsonb_array_elements(v_sets) loop
    if coalesce((v_set->>'published')::boolean, true) is false then
      continue;
    end if;
    if v_set->'items' is null or jsonb_typeof(v_set->'items') <> 'array' or jsonb_array_length(v_set->'items') = 0 then
      continue;
    end if;
    if not ((v_set->>'priceUah') ~ '^[0-9]+(?:\.[0-9]{1,2})?$') then
      continue;
    end if;

    v_set_price := round(((v_set->>'priceUah')::numeric) * 100)::int;
    if v_set_price < 0 then
      continue;
    end if;

    v_loops := 0;
    loop
      v_loops := v_loops + 1;
      exit when v_loops > 50;

      v_possible := true;
      v_set_retail := 0;
      for v_comp in select value from jsonb_array_elements(v_set->'items') loop
        v_pid := v_comp->>'productId';
        v_need := greatest(1, coalesce((v_comp->>'qty')::int, 1));
        v_have := coalesce((v_rem->>v_pid)::int, 0);
        if v_pid is null or v_have < v_need or not (v_prices ? v_pid) then
          v_possible := false;
          exit;
        end if;
        v_set_retail := v_set_retail + (v_need::bigint * (v_prices->>v_pid)::bigint);
      end loop;

      exit when not v_possible;
      exit when v_set_retail <= v_set_price;

      v_total_discount := v_total_discount + (v_set_retail - v_set_price);
      for v_comp in select value from jsonb_array_elements(v_set->'items') loop
        v_pid := v_comp->>'productId';
        v_need := greatest(1, coalesce((v_comp->>'qty')::int, 1));
        v_rem := jsonb_set(v_rem, array[v_pid], to_jsonb((v_rem->>v_pid)::int - v_need));
      end loop;
    end loop;
  end loop;

  return least(greatest(0, v_total_discount::int), greatest(0, p_subtotal - 1));
end $$;

revoke all on function public.medar_gift_sets_discount_minor(jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.medar_gift_sets_discount_minor(jsonb, integer) to service_role;

-- Update pickup order creation to automatically deduct any complete published gift set discount.
create or replace function public.medar_cod_pickup_create_v1(
  p_hash text,
  p_request_hash text,
  p_items jsonb,
  p_name text,
  p_phone text,
  p_promo text,
  p_discount integer
) returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  cart jsonb;
  x jsonb;
  m public.medar_prom_catalog_products;
  p public.medar_products;
  o public.medar_pickup_orders;
  v_discounts jsonb := '{}'::jsonb;
  v_pct integer := 0;
  v_unit integer := 0;
  snapshot jsonb := '[]'::jsonb;
  subtotal bigint := 0;
  discount integer;
  gift_discount integer := 0;
  qty integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$'
  or p_name is null or length(p_name) not between 2 and 120 or p_name ~ '[<>[:cntrl:]]'
  or p_phone is null or p_phone !~ '^[+]380[0-9]{9}$' or p_discount is null or p_discount not between 0 and 1000000
  or (p_promo is not null and p_promo !~ '^[A-Z0-9_-]{3,32}$') then
    return '{"error":"invalid"}';
  end if;

  cart := public.medar_test_cart(p_items);
  if cart ? 'error' then return cart; end if;

  perform pg_advisory_xact_lock(686432110008);
  perform 1 from public.medar_payment_settings where id = 1 and mode = 'sandbox' for share;
  if not found then return '{"error":"unavailable"}'; end if;

  select coalesce(product_discounts, '{}'::jsonb)
    into v_discounts
  from public.medar_store_settings
  where id = 1 and pickup
  for share;
  if not found then return '{"error":"unsupported_carrier"}'; end if;

  select * into o from public.medar_pickup_orders where receipt_hash = p_hash;
  if found then
    if o.request_hash <> p_request_hash then return '{"error":"conflict"}'; end if;
    return jsonb_build_object('created', false, 'status', 'unpaid', 'orderNumber', 'M-' || o.sequence_no);
  end if;

  if exists (select from public.medar_cod_tests where token_hash = p_hash) then
    return '{"error":"conflict"}';
  end if;

  if (select count(*) >= 30
        or count(*) filter (where phone = p_phone and state = 'new') >= 10
        or count(*) filter (where created_at > clock_timestamp() - interval '1 minute') >= 6
      from public.medar_pickup_orders
      where created_at > clock_timestamp() - interval '1 hour') then
    return '{"error":"rate_limit"}';
  end if;

  for x in select value from jsonb_array_elements(cart->'items') loop
    if x->>'variantIndex' <> '0' then return '{"error":"unsupported_item"}'; end if;
    select * into m from public.medar_prom_catalog_products where product_id = x->>'productId' and archived_at is null for share;
    if not found then return '{"error":"unsupported_item"}'; end if;
    select * into p from public.medar_products where id = m.product_id and published for share;
    if not found or p.price_kop not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
    qty := (x->>'quantity')::int;
    if qty > public.medar_pickup_units_v1(m.product_id, m.stock_quantity_milli) then return '{"error":"insufficient_stock"}'; end if;

    v_pct := 0;
    if v_discounts ? p.id and (v_discounts->>p.id) ~ '^[0-9]{1,2}$' then
      v_pct := (v_discounts->>p.id)::int;
    end if;
    if v_pct between 1 and 99 then
      v_unit := greatest(1, round(p.price_kop * (100 - v_pct) / 100.0)::int);
    else
      v_unit := p.price_kop;
    end if;

    subtotal := subtotal + qty::bigint * v_unit;
    snapshot := snapshot || jsonb_build_array(jsonb_build_object(
      'id', p.id, 'name', p.name, 'qty', qty, 'price', v_unit, 'cost', m.purchase_cost_minor, 'unit', m.sales_unit
    ));
  end loop;

  if subtotal not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;

  gift_discount := public.medar_gift_sets_discount_minor(snapshot, subtotal::int);
  discount := public.medar_promo_discount_minor(p_promo, subtotal::int);
  if discount is null or discount <> p_discount then return '{"error":"invalid_promo"}'; end if;

  insert into public.medar_pickup_orders(receipt_hash, request_hash, recipient_name, phone, subtotal_minor, discount_minor)
  values (p_hash, p_request_hash, p_name, p_phone, subtotal, least(subtotal::int - 1, discount + gift_discount))
  returning * into o;

  insert into public.medar_pickup_lines
  select o.id, line->>'id', line->>'name', (line->>'qty')::int, (line->>'price')::int, (line->>'cost')::int, line->>'unit'
  from jsonb_array_elements(snapshot) a(line);

  insert into public.medar_pickup_events(order_id, revision, kind) values (o.id, 1, 'created');
  return jsonb_build_object('created', true, 'status', 'unpaid', 'orderNumber', 'M-' || o.sequence_no);
end $$;

notify pgrst, 'reload schema';
commit;
