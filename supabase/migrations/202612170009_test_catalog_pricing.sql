-- Requires 001 (published catalog overrides), 006 (card pilot), 007 (delivery).
-- No sale, fulfillment, inventory, real orders or Prom import.
begin;

create table public.medar_test_prices (
  product_id text not null check (product_id ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'),
  variant_index smallint not null check (variant_index between 0 and 99),
  sku text not null check (char_length(sku) between 1 and 64),
  name text not null check (char_length(btrim(name)) between 1 and 200 and name !~ '[;[:cntrl:]]'),
  label text not null check (char_length(btrim(label)) between 1 and 80 and label !~ '[;[:cntrl:]]'),
  price_kop integer not null check (price_kop between 1 and 1000000),
  primary key (product_id,variant_index)
);
alter table public.medar_test_prices enable row level security;
revoke all on public.medar_test_prices from public, anon, authenticated, service_role;
grant select on public.medar_test_prices to service_role;

-- Snapshot of the site's static sample catalog (shared-data.js). Never seed
-- from browser storage, write to the live catalog, or infer salable quantity.
insert into public.medar_test_prices (product_id,variant_index,sku,name,label,price_kop) values
  ('honey-acacia',0,'HON-ACA','Мед білої акації','200 мл',19000),
  ('honey-acacia',1,'HON-ACA','Мед білої акації','350 мл',31000),
  ('honey-acacia',2,'HON-ACA','Мед білої акації','550 мл',46000),
  ('nuts-mix',0,'NUT-MIX','Горіхи в меді акації','350 мл',48000),
  ('nuts-mix',1,'NUT-MIX','Горіхи в меді акації','200 мл',29500),
  ('cream-seabuck',0,'CRM-SBT','Крем-мед Обліпиха','200 мл',15000),
  ('cream-seabuck',1,'CRM-SBT','Крем-мед Обліпиха','350 мл',22000),
  ('set-family',0,'SET-FAM-01','Набір «Медові традиції»','Бокс M',69000),
  ('honey-buckwheat',0,'HON-BCK','Гречаний ліміт 2026','350 мл',24000),
  ('honey-buckwheat',1,'HON-BCK','Гречаний ліміт 2026','550 мл',35000),
  ('cream-berry',0,'CRM-BRY','Крем-мед Лісова ягода','200 мл',16500),
  ('cream-berry',1,'CRM-BRY','Крем-мед Лісова ягода','350 мл',24000),
  ('cream-choco',0,'CRM-CHK','Шоколадний із фундуком','200 мл',17000),
  ('cream-choco',1,'CRM-CHK','Шоколадний із фундуком','350 мл',26000),
  ('api-course-joints',0,'CRS-JNT-30','Курс «Підтримка суглобів»','Набір 30 днів',39000),
  ('api-extract',0,'API-EXT','Витяжка трав для суглобів','100 мл',12000),
  ('wax-candle',0,'CND-WAX','Свічка з натурального воску','13 см',13000);

-- Preserve already-issued references and existing test invoices. Older
-- reservations implicitly use pickup; status/webhook RPCs are unchanged.
alter table public.medar_card_tests
  add column carrier text not null default 'pickup'
    check (carrier in ('pickup','novaposhta','ukrposhta'));

create function public.medar_test_cart(p_items jsonb) returns jsonb
language plpgsql immutable security invoker set search_path = '' as $$
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then return '{"error":"invalid"}'; end if;
  if jsonb_array_length(p_items) not between 1 and 20 or exists (
    select from jsonb_array_elements(p_items) as a(x) where jsonb_typeof(x) <> 'object'
  ) then return '{"error":"invalid"}'; end if;
  if exists (
    select from jsonb_array_elements(p_items) as a(x)
    where not (x ?& array['productId','variantIndex','quantity'])
       or x - array['productId','variantIndex','quantity'] <> '{}'::jsonb
       or jsonb_typeof(x->'productId') <> 'string'
       or x->>'productId' !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'
       or jsonb_typeof(x->'variantIndex') <> 'number' or x->>'variantIndex' !~ '^(0|[1-9][0-9]?)$'
       or jsonb_typeof(x->'quantity') <> 'number' or x->>'quantity' !~ '^[1-9][0-9]?$'
  ) or (select count(distinct (x->>'productId', x->>'variantIndex'))
          from jsonb_array_elements(p_items) as a(x)) <> jsonb_array_length(p_items)
  then return '{"error":"invalid"}'; end if;
  return (select jsonb_build_object('items',
    jsonb_agg(x order by (x->>'productId') collate "C",(x->>'variantIndex')::int))
    from jsonb_array_elements(p_items) a(x));
end
$$;

create function public.medar_test_quote(p_items jsonb) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  cart jsonb := public.medar_test_cart(p_items);
  items jsonb := cart->'items';
  lines jsonb;
  subtotal bigint;
begin
  if cart ? 'error' then return cart; end if;
  -- The storefront already overlays first-variant price/name from medar_products
  -- on the matching SKU. Respect it; a hidden product cannot fall back to seed.
  with selected as (
    select s.product_id,s.variant_index,(x->>'quantity')::int as qty,
           (case when p.id is not null then p.name else s.name end)||' · '||s.label as title,
           case when p.id is not null and s.variant_index = 0 then p.price_kop else s.price_kop end as unit
      from jsonb_array_elements(items) a(x)
      join public.medar_test_prices s
        on s.product_id = x->>'productId' and s.variant_index = (x->>'variantIndex')::int
      left join public.medar_products p on p.id = s.product_id
     where p.id is null or (p.sku = s.sku and p.published)
  )
  select jsonb_agg(jsonb_build_object('name',title,'quantity',qty,'priceKop',unit)
      order by product_id collate "C",variant_index),sum(unit::bigint*qty) into lines,subtotal
    from selected where unit > 0 and title !~ '[;[:cntrl:]]';
  if subtotal is null or subtotal not between 1 and 1000000
      or jsonb_array_length(lines) <> jsonb_array_length(items)
  then return '{"error":"unsupported_item"}'; end if;
  return jsonb_build_object('items',items,'lines',lines,'amountKop',subtotal);
end
$$;

create function public.medar_test_delivery(p_carrier text,p_subtotal integer) returns integer
language sql stable security invoker set search_path = '' as $$
  select case when p_subtotal not between 1 and 1000000 or p_subtotal is null then null
    when p_carrier = 'pickup' and pickup then 0
    when p_carrier = 'novaposhta' and novaposhta then case when p_subtotal >= 110000 then 0 else 7000 end
    when p_carrier = 'ukrposhta' and ukrposhta then case when p_subtotal >= 110000 then 0 else 4500 end
    else null end
    from public.medar_store_settings where id = 1;
$$;

create function public.medar_card_ready_v2() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select from public.medar_store_settings where id = 1 and (pickup or novaposhta or ukrposhta))
     and exists (
       select from public.medar_test_prices s left join public.medar_products p on p.id = s.product_id
        where p.id is null or (p.sku = s.sku and p.published and p.name !~ '[;[:cntrl:]]'
          and (s.variant_index <> 0 or p.price_kop between 1 and 1000000))
     );
$$;

create function public.medar_card_reserve_v2(p_hash text,p_items jsonb,p_carrier text) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  cart jsonb;
  existing public.medar_card_tests;
  ref text;
  subtotal integer;
  delivery integer;
  total integer;
  lines jsonb;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_carrier is null
     or p_carrier not in ('pickup','novaposhta','ukrposhta') then return '{"error":"invalid"}'; end if;
  cart := public.medar_test_cart(p_items);
  if cart ? 'error' then return cart; end if;
  p_items := cart->'items';

  -- Same lock/intent table as 006 so mixed deployments cannot double-create.
  perform pg_advisory_xact_lock(686432110006);
  select * into existing from public.medar_card_tests where token_hash = p_hash;
  if found then
    if existing.items <> p_items or existing.carrier <> p_carrier then return '{"error":"conflict"}'; end if;
    if existing.state = 'creating' then return '{"error":"pending"}'; end if;
    if existing.state <> 'pending' or existing.created_at <= now() - interval '1 hour'
       then return '{"error":"conflict"}'; end if;
    return jsonb_build_object('url', existing.invoice_url);
  end if;
  if (select count(*) >= 30 or count(*) filter (where created_at > now()-interval '1 minute') >= 6
      from public.medar_card_tests where created_at > now()-interval '1 hour')
  then return '{"error":"rate_limit"}'; end if;

  cart := public.medar_test_quote(p_items);
  if cart ? 'error' then return cart; end if;
  subtotal := (cart->>'amountKop')::int;
  delivery := public.medar_test_delivery(p_carrier,subtotal);
  if delivery is null then return '{"error":"unsupported_carrier"}'; end if;
  total := subtotal + delivery;
  if total not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
  lines := cart->'lines';
  if delivery > 0 then
    lines := lines || jsonb_build_array(jsonb_build_object('name',
      case when p_carrier = 'novaposhta' then 'Доставка · Нова пошта' else 'Доставка · Укрпошта' end,
      'quantity',1,'priceKop',delivery));
  end if;
  insert into public.medar_card_tests(token_hash,items,lines,amount_kop,carrier)
    values (p_hash,p_items,lines,total,p_carrier) returning reference into ref;
  return jsonb_build_object('reference',ref,'lines',lines,'amountKop',total);
end
$$;

revoke all on function public.medar_test_cart(jsonb), public.medar_test_quote(jsonb), public.medar_test_delivery(text,integer),
  public.medar_card_ready_v2(), public.medar_card_reserve_v2(text,jsonb,text) from public, anon, authenticated, service_role;
grant execute on function public.medar_test_cart(jsonb), public.medar_test_quote(jsonb), public.medar_test_delivery(text,integer),
  public.medar_card_ready_v2(), public.medar_card_reserve_v2(text,jsonb,text) to service_role;

commit;
