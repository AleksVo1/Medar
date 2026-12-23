-- Store per-product promotional discount percentages (1..99) without mutating base prices.
ALTER TABLE public.medar_store_settings
  ADD COLUMN IF NOT EXISTS product_discounts jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Required because 202612170007_store_settings.sql uses column-level UPDATE grants for service_role.
GRANT SELECT, UPDATE(product_discounts) ON public.medar_store_settings TO service_role;
