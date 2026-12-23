-- Persist storefront/admin logo permanently in Supabase medar_store_settings
-- Safe & idempotent: never overwrites existing settings.
BEGIN;

ALTER TABLE public.medar_store_settings
  ADD COLUMN IF NOT EXISTS logo_url text;

GRANT SELECT, UPDATE (logo_url) ON public.medar_store_settings TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
