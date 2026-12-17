-- Owner-only COD sandbox: requires 001 (catalog) and 007 (delivery settings).
-- Immutable unpaid records only. No addresses, contacts, payment gateway,
-- inventory changes or shipment creation.
begin;
create table if not exists public.medar_cod_tests (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  carrier text not null check (carrier in ('novaposhta','ukrposhta')),
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 20),
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) = jsonb_array_length(items)),
  subtotal_kop integer not null check (subtotal_kop between 1 and 1000000),
  delivery_kop integer not null check (delivery_kop = case when subtotal_kop >= 110000 then 0
    when carrier = 'novaposhta' then 7000 else 4500 end),
  amount_kop integer generated always as (subtotal_kop + delivery_kop) stored,
  status text not null default 'unpaid' check (status = 'unpaid'),
  created_at timestamptz not null default now()
);
create index if not exists medar_cod_recent on public.medar_cod_tests (created_at);
alter table public.medar_cod_tests enable row level security;
revoke all on public.medar_cod_tests from public, anon, authenticated, service_role;
grant select, insert on public.medar_cod_tests to service_role;

create or replace function public.medar_cod_ready() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select from public.medar_store_settings where id = 1 and (novaposhta or ukrposhta))
     and exists (select from public.medar_products where published and price_kop between 1 and 1000000);
$$;

create or replace function public.medar_cod_create(p_hash text,p_carrier text,p_items jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  existing public.medar_cod_tests;
  lines_snapshot jsonb;
  subtotal bigint;
  delivery integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_carrier is null
     or p_carrier not in ('novaposhta','ukrposhta') or p_items is null
     or jsonb_typeof(p_items) <> 'array' then return '{"error":"invalid"}'; end if;
  if jsonb_array_length(p_items) not between 1 and 20 or exists (
    select from jsonb_array_elements(p_items) a(x) where jsonb_typeof(x) <> 'object'
  ) then return '{"error":"invalid"}'; end if;
  if exists (
    select from jsonb_array_elements(p_items) a(x)
    where not (x ?& array['productId','variantIndex','quantity'])
       or x - array['productId','variantIndex','quantity'] <> '{}'::jsonb
       or jsonb_typeof(x->'productId') <> 'string'
       or x->>'productId' !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$'
       or x->'variantIndex' <> '0'::jsonb
       or jsonb_typeof(x->'quantity') <> 'number' or x->>'quantity' !~ '^[1-9][0-9]?$'
  ) or (select count(distinct x->>'productId') from jsonb_array_elements(p_items) a(x))
    <> jsonb_array_length(p_items) then return '{"error":"invalid"}'; end if;

  -- Serialize this small pilot's quota and idempotency checks. Replaying the
  -- same request returns the original receipt even after a configuration edit.
  perform pg_advisory_xact_lock(686432110008);
  select * into existing from public.medar_cod_tests where token_hash = p_hash;
  if found then
    if existing.items <> p_items or existing.carrier <> p_carrier then return '{"error":"conflict"}'; end if;
    return '{"created":false,"status":"unpaid"}';
  end if;
  if (select count(*) >= 30 or count(*) filter (where created_at > now()-interval '1 minute') >= 6
      from public.medar_cod_tests where created_at > now()-interval '1 hour')
    then return '{"error":"rate_limit"}'; end if;
  if not exists (select from public.medar_store_settings where id = 1
      and case when p_carrier = 'novaposhta' then novaposhta else ukrposhta end)
    then return '{"error":"unsupported_carrier"}'; end if;

  -- Derive all prices from the same catalog snapshot, reject partial matches.
  select jsonb_agg(jsonb_build_object('productId',p.id,'quantity',(x->>'quantity')::int,
                  'priceKop',p.price_kop) order by p.id),
         sum(p.price_kop::bigint * (x->>'quantity')::int)
    into lines_snapshot,subtotal
    from jsonb_array_elements(p_items) a(x)
    join public.medar_products p on p.id = x->>'productId'
   where p.published and p.price_kop > 0;
  if subtotal is null or subtotal not between 1 and 1000000
     or jsonb_array_length(lines_snapshot) <> jsonb_array_length(p_items)
    then return '{"error":"unsupported_item"}'; end if;

  -- Match getDeliveryFee's estimate; this is not a carrier quote.
  delivery := case when subtotal >= 110000 then 0 when p_carrier = 'novaposhta' then 7000 else 4500 end;
  insert into public.medar_cod_tests (token_hash,carrier,items,lines,subtotal_kop,delivery_kop)
    values (p_hash,p_carrier,p_items,lines_snapshot,subtotal,delivery);
  return '{"created":true,"status":"unpaid"}';
end
$$;

create or replace function public.medar_cod_status(p_hash text) returns text
language sql stable security invoker set search_path = '' as $$
  select status from public.medar_cod_tests where token_hash = p_hash;
$$;

revoke all on function public.medar_cod_ready(), public.medar_cod_create(text,text,jsonb),
  public.medar_cod_status(text) from public, anon, authenticated;
grant execute on function public.medar_cod_ready(), public.medar_cod_create(text,text,jsonb),
  public.medar_cod_status(text) to service_role;
commit;
