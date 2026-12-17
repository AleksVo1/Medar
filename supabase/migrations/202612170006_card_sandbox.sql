-- Only test invoices. No orders, fulfilment, inventory mutations or customer/card data.
-- Requires 001 (medar_products). Apply once in the Medar project.
begin;

create table public.medar_card_tests (
  reference text primary key default ('MD' || replace(gen_random_uuid()::text,'-',''))
    check (reference ~ '^MD[0-9a-f]{32}$'),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  items jsonb not null,
  lines jsonb not null,
  amount_kop integer not null check (amount_kop between 1 and 1000000),
  state text not null default 'creating'
    check (state in ('creating','pending','paid','failed','expired','reversed')),
  invoice_url text check (length(invoice_url) between 1 and 1024),
  created_at timestamptz not null default now(),
  checked_at timestamptz,
  check ((state = 'pending') = (invoice_url is not null))
);
create index medar_card_recent on public.medar_card_tests (created_at);
alter table public.medar_card_tests enable row level security;
revoke all on public.medar_card_tests from public, anon, authenticated, service_role;
grant select, insert on public.medar_card_tests to service_role;
grant update (state, invoice_url, checked_at) on public.medar_card_tests to service_role;

create function public.medar_card_ready() returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.medar_products
    where id = 'nuts-mix' and sku = 'NUT-MIX' and published
      and price_kop between 1 and 1000000 and name !~ '[;[:cntrl:]]');
$$;

-- Serialize the small owner pilot's quota and idempotency check. Never hold a
-- transaction open over the network. Only the creator may call CREATE_INVOICE.
create function public.medar_card_reserve(p_hash text, p_items jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  existing public.medar_card_tests;
  ref text;
  lines_snapshot jsonb;
  total bigint;
  item jsonb;
  qty integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_items is null
     or jsonb_typeof(p_items) <> 'array' then return '{"error":"invalid"}'; end if;
  if jsonb_array_length(p_items) <> 1 then return '{"error":"unsupported_item"}'; end if;
  item := p_items->0;
  if jsonb_typeof(item) <> 'object' then return '{"error":"invalid"}'; end if;
  if not (item ?& array['productId','variantIndex','quantity'])
     or item - array['productId','variantIndex','quantity'] <> '{}'::jsonb
     or jsonb_typeof(item->'productId') <> 'string' or jsonb_typeof(item->'variantIndex') <> 'number'
     or jsonb_typeof(item->'quantity') <> 'number' or item->>'quantity' !~ '^[1-9][0-9]?$'
  then return '{"error":"invalid"}'; end if;
  qty := (item->>'quantity')::integer;
  if item->>'productId' <> 'nuts-mix' or item->'variantIndex' <> '0'::jsonb or qty > 5
  then return '{"error":"unsupported_item"}'; end if;

  perform pg_advisory_xact_lock(686432110006);
  select * into existing from public.medar_card_tests where token_hash = p_hash;
  if found then
    if existing.items <> p_items then return '{"error":"conflict"}'; end if;
    if existing.state = 'creating' then return '{"error":"pending"}'; end if;
    if existing.state <> 'pending' or existing.created_at <= now() - interval '1 hour'
       then return '{"error":"conflict"}'; end if;
    return jsonb_build_object('url', existing.invoice_url);
  end if;
  if (select count(*) >= 30 or count(*) filter (where created_at > now()-interval '1 minute') >= 6
      from public.medar_card_tests where created_at > now()-interval '1 hour')
  then return '{"error":"rate_limit"}'; end if;

  -- 001 stores the first variant only. The pilot explicitly excludes every
  -- other SKU, even if new products are later published.
  select jsonb_build_array(jsonb_build_object('name',name,'quantity',qty,'priceKop',price_kop)),
         price_kop::bigint * qty
    into lines_snapshot,total
    from public.medar_products
   where id = 'nuts-mix' and sku = 'NUT-MIX' and published and name !~ '[;[:cntrl:]]';
  if total is null or total not between 1 and 1000000 then return '{"error":"unsupported_item"}'; end if;
  insert into public.medar_card_tests (token_hash,items,lines,amount_kop)
    values (p_hash,p_items,lines_snapshot,total) returning reference into ref;
  return jsonb_build_object('reference',ref,'lines',lines_snapshot,'amountKop',total);
end
$$;

-- The browser receives an opaque status handle, never the gateway reference.
-- Signed provider notifications always recheck; owner polling is coalesced.
create function public.medar_card_probe(p_hash text, p_reference text, p_amount integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  r public.medar_card_tests;
  should_check boolean;
begin
  if p_hash is not null and p_reference is null and p_amount is null then
    select * into r from public.medar_card_tests where token_hash = p_hash for update;
  elsif p_hash is null and p_reference is not null and p_amount is not null then
    select * into r from public.medar_card_tests where reference = p_reference and amount_kop = p_amount for update;
  else return null;
  end if;
  if r.reference is null or r.state = 'creating' then return null; end if;
  should_check := p_reference is not null or (r.state in ('pending','paid')
     and (r.checked_at is null or r.checked_at < now() - interval '10 seconds'));
  if should_check then
    update public.medar_card_tests set checked_at = now() where reference = r.reference;
  end if;
  return jsonb_build_object('reference',r.reference,'amountKop',r.amount_kop,
                            'status',r.state,'check',should_check);
end
$$;

-- Never regress a settled invoice to a pending or declined state on late
-- delivery. Reversal is terminal. A retry must not expose a spent payment URL.
create function public.medar_card_move(p_reference text,p_amount integer,p_state text,p_url text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  prior text;
begin
  select state into prior from public.medar_card_tests
   where reference = p_reference and amount_kop = p_amount for update;
  if not found then return null; end if;
  if (prior = 'creating' and p_state = 'pending' and p_url is not null)
     or (prior = 'pending' and p_state in ('paid','failed','expired','reversed') and p_url is null)
     or (prior = 'paid' and p_state = 'reversed' and p_url is null)
  then
    update public.medar_card_tests set state = p_state, invoice_url = p_url where reference = p_reference;
    return p_state;
  end if;
  return prior;
end
$$;

revoke all on function public.medar_card_ready(), public.medar_card_reserve(text,jsonb),
  public.medar_card_probe(text,text,integer), public.medar_card_move(text,integer,text,text)
  from public, anon, authenticated;
grant execute on function public.medar_card_ready(), public.medar_card_reserve(text,jsonb),
  public.medar_card_probe(text,text,integer), public.medar_card_move(text,integer,text,text)
  to service_role;
commit;
