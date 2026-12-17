-- Private Prom import drafts only. Additive; this migration neither reads nor
-- modifies the current product catalog, reviews, stock, or checkout tables.
begin;

create table public.medar_prom_import_batches (
  id uuid primary key default gen_random_uuid(),
  digest text not null unique check (digest ~ '^[0-9a-f]{64}$'),
  source_sha256 text not null check (source_sha256 ~ '^[0-9a-f]{64}$'),
  product_count integer not null check (product_count between 1 and 500),
  category_count integer not null check (category_count between 1 and 200),
  state text generated always as ('draft'::text) stored,
  created_by uuid not null,
  created_at timestamptz not null default now()
);

create table public.medar_prom_category_drafts (
  batch_id uuid not null references public.medar_prom_import_batches(id),
  prom_id text not null check (prom_id ~ '^[0-9]{1,24}$'),
  parent_prom_id text check (parent_prom_id ~ '^[0-9]{1,24}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object' and data->>'promId' = prom_id),
  state text generated always as ('draft'::text) stored,
  primary key (batch_id,prom_id),
  foreign key (batch_id,parent_prom_id) references public.medar_prom_category_drafts(batch_id,prom_id)
    deferrable initially deferred
);

create table public.medar_prom_product_drafts (
  batch_id uuid not null references public.medar_prom_import_batches(id),
  prom_id text not null check (prom_id ~ '^[0-9]{1,24}$'),
  category_prom_id text not null check (category_prom_id ~ '^[0-9]{1,24}$'),
  source_sku text generated always as (data->>'sourceSku') stored,
  data jsonb not null check (jsonb_typeof(data) = 'object' and data->>'promId' = prom_id),
  state text generated always as ('draft'::text) stored,
  primary key (batch_id,prom_id),
  foreign key (batch_id,category_prom_id) references public.medar_prom_category_drafts(batch_id,prom_id)
);
create index medar_prom_drafts_category on public.medar_prom_product_drafts(batch_id,category_prom_id);
alter table public.medar_prom_import_batches enable row level security;
alter table public.medar_prom_category_drafts enable row level security;
alter table public.medar_prom_product_drafts enable row level security;
revoke all on public.medar_prom_import_batches, public.medar_prom_category_drafts,
  public.medar_prom_product_drafts from public, anon, authenticated, service_role;
grant select on public.medar_prom_import_batches, public.medar_prom_category_drafts,
  public.medar_prom_product_drafts to service_role;

-- Stored descriptions are plain text, not renderable HTML. Null and empty
-- values are explicit. Keep text byte-for-byte as normalized by the preview.
create function public.medar_prom_text_v1(v jsonb, lim integer, nullable boolean, blank boolean)
returns boolean language sql immutable security invoker set search_path = '' as $$
  select case jsonb_typeof(v)
    when 'null' then nullable
    when 'string' then char_length(v#>>'{}') <= lim
      and (blank or char_length(btrim(v#>>'{}')) > 0)
      and translate(v#>>'{}', chr(10)||chr(9), '') !~ '[[:cntrl:]<>]'
      and v#>>'{}' !~* '&(#[0-9]{1,8}|#x[0-9a-f]{1,8}|[a-z][a-z0-9]{1,30});'
    else false end;
$$;

create function public.medar_prom_seo_v1(v jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select case when jsonb_typeof(v) = 'object' then v ?& array['sourceTitleUk','sourceDescriptionUk']
    and v - array['sourceTitleUk','sourceDescriptionUk'] = '{}'::jsonb
    and public.medar_prom_text_v1(v->'sourceTitleUk',500,true,true)
    and public.medar_prom_text_v1(v->'sourceDescriptionUk',4000,true,true) else false end;
$$;

create function public.medar_prom_image_v1(v jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select public.medar_prom_text_v1(v,1000,false,false) and
    v#>>'{}' ~ '^https://images\.prom\.ua/[A-Za-z0-9_./%~-]+\.(jpg|jpeg|png|webp|gif|avif)$'
    and strpos(v#>>'{}','..') = 0;
$$;

create function public.medar_prom_flags_v1(v jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select case when jsonb_typeof(v) = 'array' then jsonb_array_length(v) <= 50 and not exists (
    select from jsonb_array_elements(v) a(x)
    where jsonb_typeof(x) <> 'string' or x#>>'{}' !~ '^[a-z][a-z0-9_]{0,63}$'
  ) else false end;
$$;

create function public.medar_prom_product_fields_v1(v jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select
    case when jsonb_typeof(v->'imageUrls') = 'array' then jsonb_array_length(v->'imageUrls') <= 50 and not exists (
      select from jsonb_array_elements(v->'imageUrls') a(x) where not public.medar_prom_image_v1(x)
    ) else false end
    and case when jsonb_typeof(v->'characteristics') = 'array' then jsonb_array_length(v->'characteristics') <= 100 and not exists (
      select from jsonb_array_elements(v->'characteristics') a(x)
      where case when jsonb_typeof(x) = 'object' then
        not(x ?& array['name','unit','value']) or x - array['name','unit','value'] <> '{}'::jsonb
        or not public.medar_prom_text_v1(x->'name',255,false,false)
        or not public.medar_prom_text_v1(x->'unit',100,true,true)
        or not public.medar_prom_text_v1(x->'value',2000,false,true)
      else true end
    ) else false end;
$$;

-- Validate both at inspect and in the write transaction. Strict allowlists
-- ensure unknown fields (including quantities, availability and notes) fail.
create function public.medar_prom_checked_v1(p_payload jsonb) returns jsonb
language plpgsql immutable security invoker set search_path = '' as $$
declare
  cats jsonb := p_payload->'categories';
  prods jsonb := p_payload->'products';
  sorted_cats jsonb;
  sorted_prods jsonb;
  cat_fields text[] := array['promId','parentPromId','sourceRow','nameUk',
    'introUk','outroUk','imageUrl','sourceSeo','reviewFlags'];
  prod_fields text[] := array['promId','categoryPromId','sourceRow','sourceUrl','sourceSku',
    'sourceVariantGroupId','nameUk','descriptionUk','priceMinor','currency','salesUnit','declaredSalesUnit',
    'imageUrls','characteristics','sourceSeo','reviewFlags'];
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
  then raise sqlstate 'PT422' using message='invalid import'; end if;
  if octet_length(p_payload::text) > 2300000
      or not (p_payload ?& array['schemaVersion','sourceSha256','categories','products'])
      or p_payload - array['schemaVersion','sourceSha256','categories','products'] <> '{}'::jsonb
      or p_payload->'schemaVersion' <> '1'::jsonb or jsonb_typeof(p_payload->'sourceSha256') <> 'string'
      or p_payload->>'sourceSha256' !~ '^[0-9a-f]{64}$'
      or jsonb_typeof(cats) <> 'array' or jsonb_typeof(prods) <> 'array'
  then raise sqlstate 'PT422' using message='invalid import'; end if;
  if jsonb_array_length(cats) not between 1 and 200 or jsonb_array_length(prods) not between 1 and 500
     or exists(select from jsonb_array_elements(cats || prods) a(x) where jsonb_typeof(x) <> 'object')
  then raise sqlstate 'PT422' using message='invalid import size'; end if;

  if exists(select from jsonb_array_elements(cats) a(x) where
    not (x ?& cat_fields) or x - cat_fields <> '{}'::jsonb
    or jsonb_typeof(x->'promId') <> 'string' or x->>'promId' !~ '^[0-9]{1,24}$'
    or (x->'parentPromId' <> 'null'::jsonb and (jsonb_typeof(x->'parentPromId') <> 'string' or x->>'parentPromId' !~ '^[0-9]{1,24}$'))
    or jsonb_typeof(x->'sourceRow') <> 'number' or x->>'sourceRow' !~ '^[1-9][0-9]{0,5}$'
    or not public.medar_prom_text_v1(x->'nameUk',500,false,false)
    or not public.medar_prom_text_v1(x->'introUk',20000,true,true)
    or not public.medar_prom_text_v1(x->'outroUk',20000,true,true)
    or (x->'imageUrl' <> 'null'::jsonb and not public.medar_prom_image_v1(x->'imageUrl'))
    or not public.medar_prom_seo_v1(x->'sourceSeo') or not public.medar_prom_flags_v1(x->'reviewFlags')
  ) then raise sqlstate 'PT422' using message='invalid category row'; end if;

  if exists(select from jsonb_array_elements(prods) a(x) where
    not (x ?& prod_fields) or x - prod_fields <> '{}'::jsonb
    or jsonb_typeof(x->'promId') <> 'string' or x->>'promId' !~ '^[0-9]{1,24}$'
    or jsonb_typeof(x->'categoryPromId') <> 'string' or x->>'categoryPromId' !~ '^[0-9]{1,24}$'
    or jsonb_typeof(x->'sourceRow') <> 'number' or x->>'sourceRow' !~ '^[1-9][0-9]{0,5}$'
    or not public.medar_prom_text_v1(x->'sourceUrl',1000,false,false)
    or substring(x->>'sourceUrl' from '^https://medar\.prom\.ua/(?:ua/)?p([0-9]{1,24})(?:-[A-Za-z0-9_-]+)?\.html$')
          is distinct from x->>'promId'
    or not public.medar_prom_text_v1(x->'sourceSku',255,true,true)
    or (x->'sourceVariantGroupId' <> 'null'::jsonb and
        (jsonb_typeof(x->'sourceVariantGroupId') <> 'string' or x->>'sourceVariantGroupId' !~ '^[0-9]{1,24}$'))
    or not public.medar_prom_text_v1(x->'nameUk',500,false,false)
    or not public.medar_prom_text_v1(x->'descriptionUk',20000,false,true)
    or (x->'priceMinor' <> 'null'::jsonb and
        (jsonb_typeof(x->'priceMinor') <> 'number' or x->>'priceMinor' !~ '^(0|[1-9][0-9]{0,8})$'))
    or x->'currency' <> '"UAH"'::jsonb
    or x->'salesUnit' not in ('"piece"'::jsonb,'"kilogram"'::jsonb,'"100g"'::jsonb)
    or not public.medar_prom_text_v1(x->'declaredSalesUnit',100,false,true)
    or not public.medar_prom_seo_v1(x->'sourceSeo') or not public.medar_prom_flags_v1(x->'reviewFlags')
    or not public.medar_prom_product_fields_v1(x)
  ) then raise sqlstate 'PT422' using message='invalid product row'; end if;

  if (select count(distinct x->>'promId') from jsonb_array_elements(cats) a(x)) <> jsonb_array_length(cats)
     or (select count(distinct x->>'promId') from jsonb_array_elements(prods) a(x)) <> jsonb_array_length(prods)
  then raise sqlstate 'PT422' using message='duplicate Prom ID'; end if;
  if exists(
    with category_ids as (select x->>'promId' id from jsonb_array_elements(cats) a(x)),
    links as (
      select x->>'parentPromId' id from jsonb_array_elements(cats) a(x) where x->>'parentPromId' is not null
      union all
      select x->>'categoryPromId' from jsonb_array_elements(prods) a(x)
    )
    select from links l where not exists(select from category_ids c where c.id=l.id)
  ) then raise sqlstate 'PT422' using message='missing category'; end if;
  if exists(
    with recursive edges(id,parent) as (
      select x->>'promId',x->>'parentPromId' from jsonb_array_elements(cats) a(x)
    ), walk(parent,path,cycle) as (
      select parent,array[id],false from edges
      union all
      select e.parent,w.path||e.id,e.id=any(w.path)
        from walk w join edges e on e.id=w.parent where not w.cycle
    ) select from walk where cycle
  ) then raise sqlstate 'PT422' using message='category cycle'; end if;
  select jsonb_agg(x order by (x->>'promId') collate "C")
    into sorted_cats from jsonb_array_elements(cats) a(x);
  select jsonb_agg(x order by (x->>'promId') collate "C")
    into sorted_prods from jsonb_array_elements(prods) a(x);
  return jsonb_build_object('schemaVersion',1,'sourceSha256',p_payload->>'sourceSha256',
                            'categories',sorted_cats,'products',sorted_prods);
end
$$;

create function public.medar_prom_digest_v1(p_checked jsonb) returns text
language sql immutable security invoker set search_path = '' as $$
  -- Reordering rows or exporting an identical workbook again is not a new
  -- draft. Source row positions, file hash and local diagnostics are provenance.
  select encode(sha256(convert_to(jsonb_build_object('schemaVersion',1,
    'categories',(select jsonb_agg(x - 'sourceRow' order by (x->>'promId') collate "C")
                  from jsonb_array_elements(p_checked->'categories') a(x)),
    'products',(select jsonb_agg(x - 'sourceRow' order by (x->>'promId') collate "C")
                from jsonb_array_elements(p_checked->'products') a(x))
  )::text,'UTF8')),'hex');
$$;

create function public.medar_prom_inspect_v1(p_payload jsonb) returns jsonb
language plpgsql immutable security invoker set search_path = '' as $$
declare checked jsonb := public.medar_prom_checked_v1(p_payload);
begin
  return jsonb_build_object('digest',public.medar_prom_digest_v1(checked),'state','draft',
    'productCount',jsonb_array_length(checked->'products'),
    'categoryCount',jsonb_array_length(checked->'categories'));
end
$$;

create function public.medar_prom_stage_v1(p_payload jsonb,p_digest text,p_owner uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  checked jsonb := public.medar_prom_checked_v1(p_payload);
  expected text := public.medar_prom_digest_v1(checked);
  saved public.medar_prom_import_batches;
  created boolean;
begin
  if p_owner is null then raise sqlstate 'PT403' using message='owner required'; end if;
  if p_digest is distinct from expected then raise sqlstate 'PT409' using message='preview changed'; end if;
  insert into public.medar_prom_import_batches(digest,source_sha256,product_count,category_count,created_by)
    values(expected,checked->>'sourceSha256',jsonb_array_length(checked->'products'),
           jsonb_array_length(checked->'categories'),p_owner)
    on conflict(digest) do nothing returning * into saved;
  created := found;
  if created then
    insert into public.medar_prom_category_drafts(batch_id,prom_id,parent_prom_id,data)
      select saved.id,x->>'promId',x->>'parentPromId',x
        from jsonb_array_elements(checked->'categories') a(x);
    insert into public.medar_prom_product_drafts(batch_id,prom_id,category_prom_id,data)
      select saved.id,x->>'promId',x->>'categoryPromId',x
        from jsonb_array_elements(checked->'products') a(x);
  else
    select * into strict saved from public.medar_prom_import_batches where digest=expected;
  end if;
  return jsonb_build_object('batchId',saved.id,'digest',saved.digest,'state','draft',
    'productCount',saved.product_count,'categoryCount',saved.category_count,'created',created);
end
$$;

revoke all on function public.medar_prom_text_v1(jsonb,integer,boolean,boolean),
  public.medar_prom_seo_v1(jsonb), public.medar_prom_image_v1(jsonb), public.medar_prom_flags_v1(jsonb),
  public.medar_prom_product_fields_v1(jsonb), public.medar_prom_checked_v1(jsonb), public.medar_prom_digest_v1(jsonb),
  public.medar_prom_inspect_v1(jsonb), public.medar_prom_stage_v1(jsonb,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.medar_prom_text_v1(jsonb,integer,boolean,boolean),
  public.medar_prom_seo_v1(jsonb), public.medar_prom_image_v1(jsonb), public.medar_prom_flags_v1(jsonb),
  public.medar_prom_product_fields_v1(jsonb), public.medar_prom_checked_v1(jsonb), public.medar_prom_digest_v1(jsonb),
  public.medar_prom_inspect_v1(jsonb), public.medar_prom_stage_v1(jsonb,text,uuid) to service_role;

commit;
