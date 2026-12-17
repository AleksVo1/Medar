-- Requires 001, 006, 007, 008, 009 and 011.
-- Retire only the exact static sandbox identities introduced in 009.
-- No DELETE, no hold/review/order mutations, no payment mode change.
begin;

alter table public.medar_test_prices add column if not exists retired_at timestamptz;

-- 001 inserted exactly its seed values. Unpublish only on the transition
-- from active to retired for the matching 009 fixture; leave edited rows or
-- a later explicit re-publication untouched.
with retired as (
 update public.medar_test_prices p set retired_at=now()
  from (values
    ('honey-acacia',0,'HON-ACA'),('honey-acacia',1,'HON-ACA'),('honey-acacia',2,'HON-ACA'),
    ('nuts-mix',0,'NUT-MIX'),('nuts-mix',1,'NUT-MIX'),
    ('cream-seabuck',0,'CRM-SBT'),('cream-seabuck',1,'CRM-SBT'),
    ('set-family',0,'SET-FAM-01'),
    ('honey-buckwheat',0,'HON-BCK'),('honey-buckwheat',1,'HON-BCK'),
    ('cream-berry',0,'CRM-BRY'),('cream-berry',1,'CRM-BRY'),
    ('cream-choco',0,'CRM-CHK'),('cream-choco',1,'CRM-CHK'),
    ('api-course-joints',0,'CRS-JNT-30'),('api-extract',0,'API-EXT'),('wax-candle',0,'CND-WAX')
  ) as demo(product_id,variant_index,sku)
  where p.product_id=demo.product_id and p.variant_index=demo.variant_index and p.sku=demo.sku
    and p.retired_at is null
  returning p.product_id,p.variant_index,p.sku
)
update public.medar_products set published=false
 where id='nuts-mix' and sku='NUT-MIX' and name='Горіхи в меді акації'
   and description='' and price_kop=48000 and published
   and exists (select from retired where product_id='nuts-mix' and variant_index=0 and sku='NUT-MIX');

create or replace function public.medar_test_quote(p_items jsonb) returns jsonb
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
     where s.retired_at is null and (p.id is null or (p.sku = s.sku and p.published))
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

create or replace function public.medar_card_ready_v2() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select from public.medar_store_settings where id = 1 and (pickup or novaposhta or ukrposhta))
     and exists (
       select from public.medar_test_prices s left join public.medar_products p on p.id = s.product_id
        where s.retired_at is null and (p.id is null or (p.sku = s.sku and p.published and p.name !~ '[;[:cntrl:]]'
          and (s.variant_index <> 0 or p.price_kop between 1 and 1000000)))
     );
$$;

create or replace function public.medar_cod_ready() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select from public.medar_store_settings where id = 1 and (novaposhta or ukrposhta or pickup))
     and exists (
       select from public.medar_test_prices s left join public.medar_products p on p.id = s.product_id
        where s.retired_at is null and (p.id is null or (p.sku = s.sku and p.published and p.name !~ '[;[:cntrl:]]'
          and (s.variant_index <> 0 or p.price_kop between 1 and 1000000)))
     );
$$;

-- Backward-compatible endpoints also honor retirement. Reserve v2 retains
-- persisted legacy pending receipts; status, webhook and COD status RPCs
-- are unchanged.
create or replace function public.medar_card_ready() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select from public.medar_test_prices s
    join public.medar_products p on p.id=s.product_id and p.sku=s.sku
    where s.product_id='nuts-mix' and s.sku='NUT-MIX' and s.variant_index=0
      and s.retired_at is null and p.published and p.price_kop between 1 and 1000000
      and p.name !~ '[;[:cntrl:]]'
  );
$$;

create or replace function public.medar_card_reserve(p_hash text,p_items jsonb) returns jsonb
language sql volatile security invoker set search_path = '' as $$
  select public.medar_card_reserve_v2(p_hash,p_items,'pickup');
$$;

commit;
