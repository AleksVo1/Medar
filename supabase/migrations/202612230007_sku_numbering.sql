-- Renumber product SKUs sequentially as SKU-001, SKU-002, ...
-- Leaves immutable primary keys (medar_products.id) untouched so URLs, orders, and stock stay intact.
-- Safe two-step update inside a single transaction avoids UNIQUE constraint collisions.
-- Also keeps public.medar_test_prices.sku in sync for legacy rows (e.g. nuts-mix).
BEGIN;

-- Step 1: Assign collision-free temporary SKUs
UPDATE public.medar_products
SET sku = '__TMP__' || id
WHERE sku NOT LIKE 'SKU-%';

-- Step 2: Assign sequential SKU-001, SKU-002, ... ordered deterministically by category/name/id
WITH ordered AS (
  SELECT
    p.id,
    ROW_NUMBER() OVER (ORDER BY COALESCE(m.category_id, 'zzz') COLLATE "C", p.name COLLATE "C", p.id COLLATE "C") AS rn
  FROM public.medar_products p
  LEFT JOIN public.medar_prom_catalog_products m ON m.product_id = p.id
  WHERE p.sku LIKE '__TMP__%'
),
already_max AS (
  SELECT COALESCE(MAX(
    CASE
      WHEN sku ~ '^SKU-[0-9]+$' THEN SUBSTRING(sku FROM 5)::bigint
      ELSE 0
    END
  ), 0) AS max_num
  FROM public.medar_products
)
UPDATE public.medar_products p
SET sku = 'SKU-' || LPAD((already_max.max_num + ordered.rn)::text, GREATEST(3, LENGTH((already_max.max_num + ordered.rn)::text)), '0')
FROM ordered, already_max
WHERE p.id = ordered.id;

-- Step 3: Keep public.medar_test_prices.sku in sync where product_id matches
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'medar_test_prices'
  ) THEN
    UPDATE public.medar_test_prices s
    SET sku = p.sku
    FROM public.medar_products p
    WHERE p.id = s.product_id
      AND s.sku IS DISTINCT FROM p.sku;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
