-- Requires migration 013. Keep its existing grants and the legacy SEO shape.
-- Only the private import validator changes. No rows are written or published.
begin;

create or replace function public.medar_prom_seo_v1(v jsonb) returns boolean
language sql immutable security invoker set search_path = '' as $$
  select case when jsonb_typeof(v) = 'object' then v ?& array['sourceTitleUk','sourceDescriptionUk']
    and v - array['sourceTitleUk','sourceDescriptionUk','sourceDescriptionRu'] = '{}'::jsonb
    and public.medar_prom_text_v1(v->'sourceTitleUk',500,true,true)
    and public.medar_prom_text_v1(v->'sourceDescriptionUk',4000,true,true)
    and (not (v ? 'sourceDescriptionRu')
         or public.medar_prom_text_v1(v->'sourceDescriptionRu',4000,true,true))
    else false end;
$$;

commit;
