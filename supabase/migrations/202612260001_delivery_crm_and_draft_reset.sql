begin;
alter table public.medar_pickup_orders
 add column carrier text not null default 'pickup' check (carrier in ('pickup','novaposhta','ukrposhta')),
 add column delivery jsonb not null default '{}'::jsonb check (jsonb_typeof(delivery)='object');
CREATE OR REPLACE FUNCTION public.medar_cod_delivery_create_v1(
  p_hash text,
  p_request_hash text,
  p_items jsonb,
  p_name text,
  p_phone text,
  p_promo text,
  p_discount integer,
  p_carrier text,
  p_delivery jsonb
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
  gift_discount integer := 0;
  qty integer;
BEGIN
  IF p_carrier NOT IN ('novaposhta','ukrposhta') OR p_carrier IS NULL OR jsonb_typeof(p_delivery) IS DISTINCT FROM 'object' THEN RETURN '{"error":"invalid"}'; END IF;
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
  WHERE id = 1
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
        OR count(*) FILTER (WHERE phone = p_phone AND state = 'new') >= 10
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
  IF public.medar_test_delivery(p_carrier, subtotal::int) IS NULL THEN RETURN '{"error":"unsupported_carrier"}'; END IF;
  gift_discount := public.medar_gift_sets_discount_minor(snapshot, subtotal::int);
  discount := public.medar_promo_discount_minor(p_promo, subtotal::int);
  IF discount IS NULL OR discount <> p_discount THEN RETURN '{"error":"invalid_promo"}'; END IF;

  INSERT INTO public.medar_pickup_orders(receipt_hash, request_hash, recipient_name, phone, subtotal_minor, discount_minor, carrier, delivery)
  VALUES (p_hash, p_request_hash, p_name, p_phone, subtotal, least(subtotal::int - 1, discount + gift_discount), p_carrier, p_delivery)
  RETURNING * INTO o;

  INSERT INTO public.medar_pickup_lines
  SELECT o.id, line->>'id', line->>'name', (line->>'qty')::int, (line->>'price')::int, (line->>'cost')::int, line->>'unit'
  FROM jsonb_array_elements(snapshot) a(line);

  INSERT INTO public.medar_pickup_events(order_id, revision, kind) VALUES (o.id, 1, 'created');
  RETURN jsonb_build_object('created', true, 'status', 'unpaid', 'orderNumber', 'M-' || o.sequence_no);
END $$;

create function public.medar_cod_delivery_create_v2(p_hash text,p_request_hash text,p_items jsonb,p_name text,p_phone text,p_promo text,p_discount integer,p_draft_hash text,p_carrier text,p_delivery jsonb)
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
  result:=public.medar_cod_delivery_create_v1(p_hash,p_request_hash,p_items,p_name,p_phone,p_promo,p_discount,p_carrier,p_delivery);
  if result?'error' then raise exception using errcode='P4132',message=result->>'error'; end if;
  if not replay and clock_timestamp()>=deadline_at then raise exception using errcode='P4132',message='conflict'; end if;
  return result;
 exception when sqlstate 'P4132' then return jsonb_build_object('error',sqlerrm);
 end;
end $$;

create or replace function public.medar_pickup_staff_dto_v1(o public.medar_pickup_orders) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',o.id,'number','M-'||o.sequence_no,'sequence',o.sequence_no,'createdAt',o.created_at,
 'carrier',o.carrier,'delivery',o.delivery,'state',o.state,'paymentState',o.payment_state,'mode',o.mode,'recipient',jsonb_build_object('name',o.recipient_name,'phone',o.phone),
 'lines',(select jsonb_agg(jsonb_build_object('productId',l.product_id,'name',l.name,'quantity',l.quantity,
 'unitPriceMinor',l.unit_price_minor,'salesUnit',l.sales_unit) order by l.product_id) from public.medar_pickup_lines l where l.order_id=o.id),
 'subtotalMinor',o.subtotal_minor,'discountMinor',o.discount_minor,'totalMinor',o.subtotal_minor-o.discount_minor,
 'revision',o.revision,'events',(select jsonb_agg(jsonb_build_object('type',e.kind,'at',e.at) order by e.revision) from public.medar_pickup_events e where e.order_id=o.id))
$$;
create or replace function public.medar_cod_draft_reserve_v1(p_hash text,p_client text,p_items jsonb) returns jsonb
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
 select max(expires_at) into deadline_at from public.medar_cart_drafts where client_hash=p_client and state <> 'converted' and expires_at>t
 and created_at > coalesce((select max(created_at) from public.medar_cart_drafts where client_hash=p_client and state='converted'), '-infinity'::timestamptz);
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

revoke all on function public.medar_cod_delivery_create_v1(text,text,jsonb,text,text,text,integer,text,jsonb),
 public.medar_cod_delivery_create_v2(text,text,jsonb,text,text,text,integer,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_delivery_create_v1(text,text,jsonb,text,text,text,integer,text,jsonb),
 public.medar_cod_delivery_create_v2(text,text,jsonb,text,text,text,integer,text,text,jsonb) to service_role;
create function public.medar_cod_delivery_ready_v1() returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.medar_payment_settings where id=1 and mode='sandbox')
 and exists(select from public.medar_store_settings where id=1 and (novaposhta or ukrposhta))
$$;
revoke all on function public.medar_cod_delivery_ready_v1() from public,anon,authenticated,service_role;
grant execute on function public.medar_cod_delivery_ready_v1() to service_role;
notify pgrst,'reload schema';
commit;
