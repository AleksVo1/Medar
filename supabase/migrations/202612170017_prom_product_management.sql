-- Requires 016. Adds durable owner product management metadata.
-- Applying this migration never publishes, hides or archives a product.
begin;

alter table public.medar_prom_catalog_products
  add column if not exists revision integer not null default 1 check (revision >= 1),
  add column if not exists archived_at timestamptz,
  add column if not exists admin_edited boolean not null default false;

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
      where p.published and m.archived_at is null),'[]'::jsonb)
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
  mapped public.medar_prom_catalog_products;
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
      select * into mapped from public.medar_prom_catalog_products where prom_id=x->>'promId' for update;
      if mapped.archived_at is not null then continue; end if;

      -- The retained edited product is the same Prom listing, not a duplicate.
      -- Keep its SKU, text, price, visibility and review ID unchanged.
      if x->>'promId'='730201824' and (mapped.product_id is null or mapped.product_id='nuts-mix') then
        select * into original from public.medar_products where id='nuts-mix' for update;
        if found then
          if original.sku <> 'NUT-MIX' or (mapped.product_id is null and not original.published) then
            raise sqlstate 'PT409' using message='catalog conflict';
          end if;
          target := original.id;
          alias_target := true;
        end if;
      end if;

      if mapped.product_id is not null and mapped.product_id<>target then
        raise sqlstate 'PT409' using message='catalog conflict';
      end if;
      if not alias_target then
        if mapped.product_id is not null then
          if not exists(select from public.medar_products p where p.id=target and p.sku=target_sku)
            then raise sqlstate 'PT409' using message='catalog conflict'; end if;
          -- Owner edits and the separately maintained visibility win over re-imports.
          if not mapped.admin_edited then
            update public.medar_products p set name=x->>'nameUk',
              description=x->>'descriptionUk',price_kop=(x->>'priceMinor')::integer
              where p.id=target and p.sku=target_sku;
          end if;
        else
          insert into public.medar_products(id,sku,name,description,price_kop,published)
            values(target,target_sku,x->>'nameUk',x->>'descriptionUk',(x->>'priceMinor')::integer,true);
        end if;
      end if;
      insert into public.medar_prom_catalog_products as m(prom_id,product_id,category_id,sales_unit,
        declared_sales_unit,image_urls,characteristics,seo_title_uk,seo_description_uk)
        values(x->>'promId',target,x->>'categoryPromId',x->>'salesUnit',x->>'declaredSalesUnit',
          x->'imageUrls',x->'characteristics',x#>>'{sourceSeo,sourceTitleUk}',x#>>'{sourceSeo,sourceDescriptionUk}')
        on conflict(prom_id) do update set
          category_id=case when m.admin_edited then m.category_id else excluded.category_id end,
          image_urls=case when m.admin_edited then m.image_urls else excluded.image_urls end,
          sales_unit=excluded.sales_unit,declared_sales_unit=excluded.declared_sales_unit,
          characteristics=excluded.characteristics,seo_title_uk=excluded.seo_title_uk,
          seo_description_uk=excluded.seo_description_uk,revision=m.revision+1;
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

-- Product fields deliberately exclude warehouse quantities, payment settings,
-- Prom source metadata, owner identifiers, and review data.
create or replace function public.medar_products_admin_row_v1(p_id text) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id',p.id,'sku',p.sku,'categoryId',m.category_id,'name',p.name,
    'description',p.description,'priceMinor',p.price_kop,'salesUnit',m.sales_unit,
    'declaredSalesUnit',m.declared_sales_unit,'imageUrls',m.image_urls,'characteristics',m.characteristics,
    'seoTitleUk',m.seo_title_uk,'seoDescriptionUk',m.seo_description_uk,
    'published',p.published,'revision',m.revision)
  from public.medar_products p join public.medar_prom_catalog_products m on m.product_id=p.id
  where p.id=p_id and m.archived_at is null;
$$;

create or replace function public.medar_products_admin_list_v1() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'categories',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'parentId',c.parent_id,'name',c.name) order by c.id collate "C")
      from public.medar_prom_catalog_categories c),'[]'::jsonb),
    'products',coalesce((select jsonb_agg(public.medar_products_admin_row_v1(m.product_id)
      order by m.product_id collate "C")
      from public.medar_prom_catalog_products m where m.archived_at is null),'[]'::jsonb)
  );
$$;

create or replace function public.medar_product_admin_save_v1(
  p_id text,p_revision integer,p_name text,p_description text,p_price integer,
  p_category text,p_images jsonb,p_published boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  item public.medar_prom_catalog_products;
  o public.medar_products;
  changed boolean;
begin
  if p_id is null or p_id !~ '^(nuts-mix|prom-[0-9]{1,24})$' or p_revision is null or p_revision < 1 or
     p_name is null or p_name ~ '[[:cntrl:]]' or
     not coalesce(public.medar_prom_text_v1(to_jsonb(p_name),200,false,false),false) or
     not coalesce(public.medar_prom_text_v1(to_jsonb(p_description),12000,false,true),false) or
     p_price is null or p_price not between 1 and 100000000 or
     p_category is null or p_category !~ '^[0-9]{1,24}$' or p_published is null or
     jsonb_typeof(p_images) is distinct from 'array'
  then raise sqlstate 'PT400' using message='invalid input'; end if;
  if jsonb_array_length(p_images)>50 or exists(
    select from jsonb_array_elements(p_images) i(x) where not public.medar_prom_image_v1(x)
  ) then raise sqlstate 'PT400' using message='invalid input'; end if;

  select * into item from public.medar_prom_catalog_products where product_id=p_id for update;
  if not found or item.archived_at is not null then raise sqlstate 'PT404' using message='product not found'; end if;
  if p_revision is distinct from item.revision then raise sqlstate 'PT409' using message='stale'; end if;
  if not exists(select from public.medar_prom_catalog_categories where id=p_category) then
    raise sqlstate 'PT422' using message='invalid category';
  end if;
  select * into strict o from public.medar_products where id=p_id for update;
  changed := (o.name,o.description,o.price_kop,item.category_id,item.image_urls)
    is distinct from (p_name,p_description,p_price,p_category,p_images);

  update public.medar_products set name=p_name,description=p_description,price_kop=p_price,published=p_published where id=p_id;
  update public.medar_prom_catalog_products set category_id=p_category,image_urls=p_images,
    admin_edited=admin_edited or changed, revision=revision+1 where product_id=p_id;
  return public.medar_products_admin_row_v1(p_id);
end
$$;

create or replace function public.medar_product_admin_archive_v1(p_id text,p_revision integer) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  item public.medar_prom_catalog_products;
begin
  if p_id is null or p_id !~ '^(nuts-mix|prom-[0-9]{1,24})$' or p_revision is null or p_revision < 1
  then raise sqlstate 'PT400' using message='invalid input'; end if;
  select * into item from public.medar_prom_catalog_products where product_id=p_id for update;
  if not found or item.archived_at is not null then raise sqlstate 'PT404' using message='product not found'; end if;
  if p_revision is distinct from item.revision then raise sqlstate 'PT409' using message='stale'; end if;
  -- Keep the canonical product identity and every existing reference. Old
  -- public comment/checkout lookups also honor this flag without schema coupling.
  update public.medar_products set published=false where id=p_id;
  update public.medar_prom_catalog_products set archived_at=clock_timestamp(),revision=revision+1
    where product_id=p_id returning * into item;
  return jsonb_build_object('id',item.product_id,'revision',item.revision,'archived',true);
end
$$;

revoke all on function public.medar_products_admin_row_v1(text),public.medar_products_admin_list_v1(),
  public.medar_product_admin_save_v1(text,integer,text,text,integer,text,jsonb,boolean),
  public.medar_product_admin_archive_v1(text,integer) from public, anon, authenticated, service_role;
grant execute on function public.medar_products_admin_list_v1(),
  public.medar_product_admin_save_v1(text,integer,text,text,integer,text,jsonb,boolean),
  public.medar_product_admin_archive_v1(text,integer) to service_role;

commit;
