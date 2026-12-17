-- Explicit publication of a saved Prom XLSX draft (requires 001, 013, 015).
-- Additive. Applying this migration alone never publishes or changes a product.
begin;

alter table public.medar_prom_import_batches add column if not exists published_at timestamptz;

create table if not exists public.medar_prom_catalog_categories (
  id text primary key check (id ~ '^[0-9]{1,24}$'),
  parent_id text references public.medar_prom_catalog_categories(id) deferrable initially deferred,
  name text not null check (char_length(btrim(name)) between 1 and 500)
);
create table if not exists public.medar_prom_catalog_products (
  prom_id text primary key check (prom_id ~ '^[0-9]{1,24}$'),
  product_id text not null unique references public.medar_products(id),
  category_id text not null references public.medar_prom_catalog_categories(id),
  sales_unit text not null check (sales_unit in ('piece','kilogram','100g')),
  declared_sales_unit text not null,
  image_urls jsonb not null check (jsonb_typeof(image_urls)='array'),
  characteristics jsonb not null check (jsonb_typeof(characteristics)='array'),
  seo_title_uk text,
  seo_description_uk text
);
alter table public.medar_prom_catalog_categories enable row level security;
alter table public.medar_prom_catalog_products enable row level security;
revoke all on public.medar_prom_catalog_categories, public.medar_prom_catalog_products
  from public, anon, authenticated, service_role;

-- Explicit public allowlist, with canonical Medar fields read afresh. No join
-- to private drafts, source metadata, or stock. Deleted/unpublished Medar rows
-- cannot be exposed by this RPC.
create or replace function public.medar_prom_catalog_v1() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'categories', coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'parentId',c.parent_id,'name',c.name) order by c.id collate "C")
      from public.medar_prom_catalog_categories c),'[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'sku',p.sku,'categoryId',m.category_id,'name',p.name,
      'description',p.description,'priceMinor',p.price_kop,'salesUnit',m.sales_unit,
      'declaredSalesUnit',m.declared_sales_unit,'imageUrls',m.image_urls,
      'characteristics',m.characteristics,'seoTitleUk',m.seo_title_uk,
      'seoDescriptionUk',m.seo_description_uk) order by p.id collate "C")
      from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
      where p.published),'[]'::jsonb)
  );
$$;

create or replace function public.medar_prom_publish_v1(p_batch uuid,p_digest text,p_owner uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  batch public.medar_prom_import_batches;
  x jsonb;
  target text;
  target_sku text;
  original public.medar_products;
  alias_target boolean;
  mapped text;
  replayed boolean;
begin
  if p_owner is null then raise sqlstate 'PT403' using message='owner required'; end if;

  -- A new version cannot be staged between checking the latest saved draft
  -- and writing the public catalog. Concurrent stage INSERTs/publishes wait.
  lock table public.medar_prom_import_batches in share row exclusive mode;
  select * into batch from public.medar_prom_import_batches where id=p_batch and created_by=p_owner;
  if not found then raise sqlstate 'PT404' using message='draft not found'; end if;
  if p_digest is distinct from batch.digest then raise sqlstate 'PT409' using message='preview changed'; end if;
  replayed := batch.published_at is not null;

  if not replayed then
    if batch.id is distinct from (
      select id from public.medar_prom_import_batches
      where created_by=p_owner order by created_at desc,id desc limit 1
    ) then raise sqlstate 'PT409' using message='preview changed'; end if;

    if (select count(*) from public.medar_prom_product_drafts where batch_id=batch.id) <> batch.product_count
      or (select count(*) from public.medar_prom_category_drafts where batch_id=batch.id) <> batch.category_count
      then raise sqlstate 'PT422' using message='invalid catalog'; end if;

    if exists(select from public.medar_prom_product_drafts d where d.batch_id=batch.id and (
      char_length(btrim(d.data->>'nameUk')) not between 1 and 200
      or char_length(d.data->>'descriptionUk') > 12000
      or d.data->>'priceMinor' is null
      or (d.data->>'priceMinor')::bigint not between 1 and 100000000
    )) then raise sqlstate 'PT422' using message='invalid catalog'; end if;

    insert into public.medar_prom_catalog_categories as c(id,parent_id,name)
      select d.prom_id,d.parent_prom_id,d.data->>'nameUk'
        from public.medar_prom_category_drafts d where d.batch_id=batch.id
      on conflict(id) do update set parent_id=excluded.parent_id,name=excluded.name;

    for x in select d.data from public.medar_prom_product_drafts d
      where d.batch_id=batch.id order by d.prom_id collate "C"
    loop
      target := 'prom-' || (x->>'promId');
      target_sku := 'PROM-' || (x->>'promId');
      alias_target := false;
      select product_id into mapped from public.medar_prom_catalog_products where prom_id=x->>'promId';

      -- The retained edited product is the same Prom listing, not a duplicate.
      -- Keep its SKU, text, price, visibility and review ID unchanged.
      if x->>'promId'='730201824' and (mapped is null or mapped='nuts-mix') then
        select * into original from public.medar_products where id='nuts-mix' for update;
        if found then
          if original.sku <> 'NUT-MIX' or not original.published then
            raise sqlstate 'PT409' using message='catalog conflict';
          end if;
          target := original.id;
          alias_target := true;
        end if;
      end if;

      if mapped is not null and mapped<>target then
        raise sqlstate 'PT409' using message='catalog conflict';
      end if;
      if not alias_target then
        if mapped is not null then
          update public.medar_products p set name=x->>'nameUk',
            description=x->>'descriptionUk',price_kop=(x->>'priceMinor')::integer,published=true
            where p.id=target and p.sku=target_sku;
          if not found then raise sqlstate 'PT409' using message='catalog conflict'; end if;
        else
          insert into public.medar_products(id,sku,name,description,price_kop,published)
            values(target,target_sku,x->>'nameUk',x->>'descriptionUk',(x->>'priceMinor')::integer,true);
        end if;
      end if;
      insert into public.medar_prom_catalog_products as m(prom_id,product_id,category_id,sales_unit,
        declared_sales_unit,image_urls,characteristics,seo_title_uk,seo_description_uk)
        values(x->>'promId',target,x->>'categoryPromId',x->>'salesUnit',x->>'declaredSalesUnit',
          x->'imageUrls',x->'characteristics',x#>>'{sourceSeo,sourceTitleUk}',x#>>'{sourceSeo,sourceDescriptionUk}')
        on conflict(prom_id) do update set category_id=excluded.category_id,sales_unit=excluded.sales_unit,
          declared_sales_unit=excluded.declared_sales_unit,image_urls=excluded.image_urls,
          characteristics=excluded.characteristics,seo_title_uk=excluded.seo_title_uk,
          seo_description_uk=excluded.seo_description_uk;
    end loop;
    -- Fail atomically rather than produce an unreadable partial response.
    if octet_length(public.medar_prom_catalog_v1()::text) > 3500000
      then raise sqlstate 'PT422' using message='catalog too large'; end if;

    update public.medar_prom_import_batches set published_at=clock_timestamp() where id=batch.id
      returning * into batch;
  end if;
  return jsonb_build_object('state','published','batchId',batch.id,'digest',batch.digest,
    'productCount',batch.product_count,'categoryCount',batch.category_count,
    'publishedAt',batch.published_at,'replayed',replayed);
exception when unique_violation or foreign_key_violation then
  raise sqlstate 'PT409' using message='catalog conflict';
end
$$;

revoke all on function public.medar_prom_catalog_v1(), public.medar_prom_publish_v1(uuid,text,uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.medar_prom_catalog_v1(), public.medar_prom_publish_v1(uuid,text,uuid) to service_role;
commit;
