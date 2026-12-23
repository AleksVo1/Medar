-- Add Russian localization columns for products and categories
-- Safe & idempotent: never overwrites existing data.
BEGIN;

ALTER TABLE public.medar_products
  ADD COLUMN IF NOT EXISTS name_ru text,
  ADD COLUMN IF NOT EXISTS description_ru text;

ALTER TABLE public.medar_prom_catalog_categories
  ADD COLUMN IF NOT EXISTS name_ru text;

GRANT SELECT, UPDATE (name_ru, description_ru) ON public.medar_products TO service_role;
GRANT SELECT, UPDATE (name_ru) ON public.medar_prom_catalog_categories TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
