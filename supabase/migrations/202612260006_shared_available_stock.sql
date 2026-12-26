-- Public projection only: whole purchasable sale units, excluding active reservations.
begin;
create or replace function public.medar_prom_catalog_v1() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'categories', coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'parentId',c.parent_id,'name',c.name) order by c.id collate "C")
      from public.medar_prom_catalog_categories c),'[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
      'id',p.id,'sku',p.sku,'categoryId',m.category_id,'name',p.name,
      'description',p.description,'priceMinor',p.price_kop,'salesUnit',m.sales_unit,
      'inStock',a.available>0,'availableUnits',a.available,
      'declaredSalesUnit',m.declared_sales_unit,'imageUrls',m.image_urls,
      'characteristics',m.characteristics,'seoTitleUk',m.seo_title_uk,
      'seoDescriptionUk',m.seo_description_uk) order by p.id collate "C")
      from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
      cross join lateral public.medar_sandbox_allocation_v1(m.product_id,m.stock_quantity_milli,statement_timestamp()) a
      where p.published and m.archived_at is null),'[]'::jsonb)
  );
$$;

create or replace function public.medar_cod_pickup_stock_v2() returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('complete',true,'adjustments',coalesce(jsonb_agg(jsonb_build_object('productId',m.product_id,
 'availableUnits',s.available,'reservedUnits',s.reserved,'issuedUnits',s.issued) order by m.product_id),'[]'))
 from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id,
 lateral public.medar_sandbox_allocation_v1(m.product_id,m.stock_quantity_milli,statement_timestamp()) s
 where p.published and m.archived_at is null
$$;

notify pgrst, 'reload schema';
commit;
