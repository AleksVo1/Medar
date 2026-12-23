-- Store custom gift sets created in Admin and displayed on the storefront
-- Safe & idempotent: never overwrites existing settings.
BEGIN;

ALTER TABLE public.medar_store_settings
  ADD COLUMN IF NOT EXISTS gift_sets jsonb NOT NULL DEFAULT '[]'::jsonb;

GRANT SELECT, UPDATE (gift_sets) ON public.medar_store_settings TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
