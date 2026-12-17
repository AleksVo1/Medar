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
      'inStock',a.units>0,'availableUnits',a.units,
      'declaredSalesUnit',m.declared_sales_unit,'imageUrls',m.image_urls,
      'characteristics',m.characteristics,'seoTitleUk',m.seo_title_uk,
      'seoDescriptionUk',m.seo_description_uk) order by p.id collate "C")
      from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
      cross join lateral (select greatest(0,coalesce(m.stock_quantity_milli,0)/1000 -
        coalesce((select sum(h.quantity) from public.medar_catalog_test_holds h
          where h.product_id=m.product_id and h.expires_at>statement_timestamp()),0) -
        coalesce((select sum(h.quantity) from public.medar_catalog_card_holds h
          where h.product_id=m.product_id and h.expires_at>statement_timestamp()),0))::bigint as units) a
      where p.published and m.archived_at is null),'[]'::jsonb)
  );
$$;

notify pgrst, 'reload schema';
commit;
