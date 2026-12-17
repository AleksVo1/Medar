-- Requires 001–019. No real orders, payments, fulfillment, mutation of warehouse
-- stock, or customer contact data. One cart item is a whole catalog sale unit.
begin;
create table if not exists public.medar_catalog_test_holds (
  token_hash text not null references public.medar_cod_tests(token_hash),
  product_id text not null,
  quantity integer not null check (quantity between 1 and 99),
  expires_at timestamptz not null,
  primary key(token_hash,product_id)
);
create index if not exists medar_catalog_test_holds_active
  on public.medar_catalog_test_holds(product_id,expires_at);
alter table public.medar_catalog_test_holds enable row level security;
revoke all on public.medar_catalog_test_holds from public, anon, authenticated, service_role;

create or replace function public.medar_cod_catalog_ready_v1() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (select from public.medar_payment_settings where id=1 and mode='sandbox')
    and exists (select from public.medar_store_settings where id=1 and (pickup or novaposhta or ukrposhta))
    and exists (select from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
      where p.published and m.archived_at is null and m.stock_quantity_milli>=1000
        and p.price_kop between 1 and 1000000);
$$;

create or replace function public.medar_cod_catalog_create_v1(p_hash text,p_carrier text,p_items jsonb) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  cart jsonb;
  existing public.medar_cod_tests;
  item jsonb;
  lines jsonb := '[]';
  qty integer;
  item_id text;
  product public.medar_products;
  meta public.medar_prom_catalog_products;
  held bigint;
  subtotal bigint := 0;
  delivery integer;
  checked_at timestamptz;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_carrier is null
      or p_carrier not in ('pickup','novaposhta','ukrposhta') then return '{"error":"invalid"}'; end if;
  cart := public.medar_test_cart(p_items);
  if cart ? 'error' then return cart; end if;
  p_items := cart->'items';
  if exists(select from jsonb_array_elements(p_items) a(x) where x->'variantIndex'<>'0'::jsonb)
    then return '{"error":"unsupported_item"}'; end if;
  -- Same advisory key as legacy COD: serialize all sandbox receipts and quota checks.
  perform pg_advisory_xact_lock(686432110008);
  select * into existing from public.medar_cod_tests where token_hash=p_hash;
  if found then
    if existing.items<>p_items or existing.carrier<>p_carrier then return '{"error":"conflict"}'; end if;
    return '{"created":false,"status":"unpaid"}';
  end if;

  perform 1 from public.medar_payment_settings where id=1 and mode='sandbox' for share;
  if not found then return '{"error":"unavailable"}'; end if;
  perform 1 from public.medar_store_settings where id=1 and
    case p_carrier when 'pickup' then pickup when 'novaposhta' then novaposhta else ukrposhta end for share;
  if not found then return '{"error":"unsupported_carrier"}'; end if;
  checked_at := clock_timestamp();
  if (select count(*)>=30 or count(*) filter(where created_at>checked_at-interval '1 minute')>=6
      from public.medar_cod_tests where created_at>checked_at-interval '1 hour') then return '{"error":"rate_limit"}'; end if;
  -- Deterministic lock order, same metadata-first order as inventory editing.
  -- No inserts until all lines validate; priced snapshot and holds commit together.
  for item in select value from jsonb_array_elements(p_items) loop
    item_id := item->>'productId';
    qty := (item->>'quantity')::integer;
    select * into meta from public.medar_prom_catalog_products where product_id=item_id and archived_at is null for share;
    if not found then return '{"error":"unsupported_item"}'; end if;
    select * into product from public.medar_products where id=item_id and published for share;
    if not found or product.price_kop not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
    select coalesce(sum(h.quantity),0) into held from public.medar_catalog_test_holds h
      where h.product_id=item_id and h.expires_at>checked_at;
    if coalesce(meta.stock_quantity_milli,0)/1000-held < qty then return '{"error":"insufficient_stock"}'; end if;
    subtotal := subtotal + product.price_kop::bigint*qty;
    lines := lines || jsonb_build_array(item || jsonb_build_object('priceKop',product.price_kop,'salesUnit',meta.sales_unit));
  end loop;
  if subtotal not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
  delivery := public.medar_test_delivery(p_carrier,subtotal::integer);
  if delivery is null then return '{"error":"unsupported_carrier"}'; end if;
  insert into public.medar_cod_tests(token_hash,carrier,items,lines,subtotal_kop,delivery_kop)
    values (p_hash,p_carrier,p_items,lines,subtotal,delivery);
  insert into public.medar_catalog_test_holds(token_hash,product_id,quantity,expires_at)
    select p_hash,x->>'productId',(x->>'quantity')::integer,clock_timestamp()+interval '15 minutes'
      from jsonb_array_elements(p_items) a(x);
  return '{"created":true,"status":"unpaid"}';
end;
$$;
revoke all on function public.medar_cod_catalog_ready_v1(), public.medar_cod_catalog_create_v1(text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.medar_cod_catalog_ready_v1(), public.medar_cod_catalog_create_v1(text,text,jsonb) to service_role;
create or replace function public.medar_prom_catalog_v1() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'categories', coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'parentId',c.parent_id,'name',c.name) order by c.id collate "C")
      from public.medar_prom_catalog_categories c),'[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'sku',p.sku,'categoryId',m.category_id,'name',p.name,
      'description',p.description,'priceMinor',p.price_kop,'salesUnit',m.sales_unit,
      'inStock',coalesce(m.stock_quantity_milli>=1000,false),
      'declaredSalesUnit',m.declared_sales_unit,'imageUrls',m.image_urls,
      'characteristics',m.characteristics,'seoTitleUk',m.seo_title_uk,
      'seoDescriptionUk',m.seo_description_uk) order by p.id collate "C")
      from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
      where p.published and m.archived_at is null),'[]'::jsonb)
  );
$$;

notify pgrst, 'reload schema';
commit;
