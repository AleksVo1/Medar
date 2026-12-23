-- Store per-product promotional discount percentages (1..99) without mutating base prices.
ALTER TABLE public.medar_store_settings
  ADD COLUMN IF NOT EXISTS product_discounts jsonb NOT NULL DEFAULT '{}'::jsonb;
