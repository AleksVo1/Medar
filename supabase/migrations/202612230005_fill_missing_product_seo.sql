-- Fill missing seo_title_uk and seo_description_uk for all existing catalog products
-- Safe & idempotent: never overwrites custom SEO already set by the owner.
BEGIN;

UPDATE public.medar_prom_catalog_products m
SET seo_title_uk = LEFT(
  TRIM(p.name) || ' — купити в Одесі та з доставкою по Україні | Медар',
  120
)
FROM public.medar_products p
WHERE p.id = m.product_id
  AND m.archived_at IS NULL
  AND (m.seo_title_uk IS NULL OR BTRIM(m.seo_title_uk) = '');

UPDATE public.medar_prom_catalog_products m
SET seo_description_uk = LEFT(
  CASE
    WHEN BTRIM(COALESCE(p.description, '')) <> '' THEN
      REGEXP_REPLACE(
        REGEXP_REPLACE(p.description, '<[^>]+>', ' ', 'g'),
        '\s+',
        ' ',
        'g'
      )
    ELSE
      'Купити ' || TRIM(p.name) ||
      CASE WHEN c.name IS NOT NULL AND BTRIM(c.name) <> '' THEN ' (' || TRIM(c.name) || ')' ELSE '' END ||
      ' у медовій крамничці «Медар» в Одесі. Натуральна продукція, швидка доставка по Україні.'
  END,
  160
)
FROM public.medar_products p
JOIN public.medar_prom_catalog_products source ON source.product_id = p.id
LEFT JOIN public.medar_prom_catalog_categories c ON c.id = source.category_id
WHERE p.id = m.product_id
  AND m.archived_at IS NULL
  AND (m.seo_description_uk IS NULL OR BTRIM(m.seo_description_uk) = '');

COMMIT;
