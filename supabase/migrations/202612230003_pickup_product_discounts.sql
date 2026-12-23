-- Apply per-product discounts from medar_store_settings.product_discounts when creating pickup orders
-- while keeping base prices untouched in medar_products.

CREATE OR REPLACE FUNCTION public.medar_cod_pickup_create_v1(
  p_hash text,
  p_request_hash text,
  p_items jsonb,
  p_name text,
  p_phone text,
  p_promo text,
  p_discount integer
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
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
  qty integer;
BEGIN
  IF p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_request_hash IS NULL OR p_request_hash !~ '^[0-9a-f]{64}$'
  OR p_name IS NULL OR length(p_name) NOT BETWEEN 2 AND 120 OR p_name ~ '[<>[:cntrl:]]'
  OR p_phone IS NULL OR p_phone !~ '^[+]380[0-9]{9}$' OR p_discount IS NULL OR p_discount NOT BETWEEN 0 AND 1000000
  OR (p_promo IS NOT NULL AND p_promo !~ '^[A-Z0-9_-]{3,32}$') THEN
    RETURN '{"error":"invalid"}';
  END IF;

  cart := public.medar_test_cart(p_items);
  IF cart ? 'error' THEN RETURN cart; END IF;

  PERFORM pg_advisory_xact_lock(686432110008);
  PERFORM 1 FROM public.medar_payment_settings WHERE id = 1 AND mode = 'sandbox' FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"unavailable"}'; END IF;

  SELECT COALESCE(product_discounts, '{}'::jsonb)
    INTO v_discounts
  FROM public.medar_store_settings
  WHERE id = 1 AND pickup
  FOR SHARE;
  IF NOT FOUND THEN RETURN '{"error":"unsupported_carrier"}'; END IF;

  SELECT * INTO o FROM public.medar_pickup_orders WHERE receipt_hash = p_hash;
  IF FOUND THEN
    IF o.request_hash <> p_request_hash THEN RETURN '{"error":"conflict"}'; END IF;
    RETURN jsonb_build_object('created', false, 'status', 'unpaid', 'orderNumber', 'M-' || o.sequence_no);
  END IF;

  IF EXISTS (SELECT FROM public.medar_cod_tests WHERE token_hash = p_hash) THEN
    RETURN '{"error":"conflict"}';
  END IF;

  IF (SELECT count(*) >= 30
        OR count(*) FILTER (WHERE phone = p_phone AND state = 'new') >= 3
        OR count(*) FILTER (WHERE created_at > clock_timestamp() - interval '1 minute') >= 6
      FROM public.medar_pickup_orders
      WHERE created_at > clock_timestamp() - interval '1 hour') THEN
    RETURN '{"error":"rate_limit"}';
  END IF;

  FOR x IN SELECT value FROM jsonb_array_elements(cart->'items') LOOP
    IF x->>'variantIndex' <> '0' THEN RETURN '{"error":"unsupported_item"}'; END IF;
    SELECT * INTO m FROM public.medar_prom_catalog_products WHERE product_id = x->>'productId' AND archived_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN '{"error":"unsupported_item"}'; END IF;
    SELECT * INTO p FROM public.medar_products WHERE id = m.product_id AND published FOR SHARE;
    IF NOT FOUND OR p.price_kop NOT BETWEEN 1 AND 1000000 THEN RETURN '{"error":"unsupported_item"}'; END IF;
    qty := (x->>'quantity')::int;
    IF qty > public.medar_pickup_units_v1(m.product_id, m.stock_quantity_milli) THEN RETURN '{"error":"insufficient_stock"}'; END IF;

    v_pct := 0;
    IF v_discounts ? p.id AND (v_discounts->>p.id) ~ '^[0-9]{1,2}$' THEN
      v_pct := (v_discounts->>p.id)::int;
    END IF;
    IF v_pct BETWEEN 1 AND 99 THEN
      v_unit := GREATEST(1, round(p.price_kop * (100 - v_pct) / 100.0)::int);
    ELSE
      v_unit := p.price_kop;
    END IF;

    subtotal := subtotal + qty::bigint * v_unit;
    snapshot := snapshot || jsonb_build_array(jsonb_build_object(
      'id', p.id, 'name', p.name, 'qty', qty, 'price', v_unit, 'cost', m.purchase_cost_minor, 'unit', m.sales_unit
    ));
  END LOOP;

  IF subtotal NOT BETWEEN 1 AND 1000000 THEN RETURN '{"error":"unsupported_item"}'; END IF;
  discount := public.medar_promo_discount_minor(p_promo, subtotal::int);
  IF discount IS NULL OR discount <> p_discount THEN RETURN '{"error":"invalid_promo"}'; END IF;

  INSERT INTO public.medar_pickup_orders(receipt_hash, request_hash, recipient_name, phone, subtotal_minor, discount_minor)
  VALUES (p_hash, p_request_hash, p_name, p_phone, subtotal, discount)
  RETURNING * INTO o;

  INSERT INTO public.medar_pickup_lines
  SELECT o.id, line->>'id', line->>'name', (line->>'qty')::int, (line->>'price')::int, (line->>'cost')::int, line->>'unit'
  FROM jsonb_array_elements(snapshot) a(line);

  INSERT INTO public.medar_pickup_events(order_id, revision, kind) VALUES (o.id, 1, 'created');
  RETURN jsonb_build_object('created', true, 'status', 'unpaid', 'orderNumber', 'M-' || o.sequence_no);
END $$;
