-- Owner-managed catalog media. No import inputs, orders or product rows are changed.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('medar-product-photos','medar-product-photos',false,1048576,array['image/jpeg'])
on conflict (id) do nothing;
do $$ begin
 if not exists(select from storage.buckets where id='medar-product-photos' and name=id and not public
    and file_size_limit=1048576 and allowed_mime_types=array['image/jpeg']) then
   raise exception 'medar-product-photos bucket configuration mismatch';
 end if;
end $$;
-- Only the server is allowed to use this bucket. Restrictive policies coexist with
-- any existing permissive per-project storage policy and do not alter other buckets.
drop policy if exists medar_product_photos_internal on storage.objects;
create policy medar_product_photos_internal on storage.objects as restrictive
 for all to anon,authenticated using(bucket_id<>'medar-product-photos')
 with check(bucket_id<>'medar-product-photos');

create or replace function public.medar_product_photo_access_v1(p_id text,p_url text,p_owner boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.medar_prom_catalog_products m join public.medar_products p on p.id=m.product_id
  join storage.buckets b on b.id='medar-product-photos' and not b.public
  where m.product_id=p_id and m.archived_at is null and (p_owner or p.published)
    and ((p_url is null and p_owner) or m.image_urls ? p_url));
$$;
revoke all on function public.medar_product_photo_access_v1(text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.medar_product_photo_access_v1(text,text,boolean) to service_role;

create or replace function public.medar_product_admin_save_v1(
  p_id text,p_revision integer,p_name text,p_description text,p_price integer,
  p_category text,p_images jsonb,p_published boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  item public.medar_prom_catalog_products;
  o public.medar_products;
  changed boolean;
begin
  if p_id is null or p_id !~ '^(nuts-mix|prom-[0-9]{1,24})$' or p_revision is null or p_revision < 1 or
     p_name is null or p_name ~ '[[:cntrl:]]' or
     not coalesce(public.medar_prom_text_v1(to_jsonb(p_name),200,false,false),false) or
     not coalesce(public.medar_prom_text_v1(to_jsonb(p_description),12000,false,true),false) or
     p_price is null or p_price not between 1 and 100000000 or
     p_category is null or p_category !~ '^[0-9]{1,24}$' or p_published is null or
     jsonb_typeof(p_images) is distinct from 'array'
  then raise sqlstate 'PT400' using message='invalid input'; end if;
  if jsonb_array_length(p_images)>50 or exists(
    select from jsonb_array_elements(p_images) i(x) where not coalesce(public.medar_prom_image_v1(x),false)
     and not (jsonb_typeof(x)='string' and
       (x#>>'{}') ~ ('^/api/medar-prom-catalog[?]photo='||p_id||'[.][0-9a-f]{64}[.]jpg$') and
       exists(select from storage.objects obj join storage.buckets b on b.id=obj.bucket_id
        where b.id='medar-product-photos' and not b.public and obj.name =
          p_id||'/'||substring((x#>>'{}') from '[.]([0-9a-f]{64})[.]jpg$')||'.jpg'))
  ) then raise sqlstate 'PT400' using message='invalid input'; end if;

  select * into item from public.medar_prom_catalog_products where product_id=p_id for update;
  if not found or item.archived_at is not null then raise sqlstate 'PT404' using message='product not found'; end if;
  if p_revision is distinct from item.revision then raise sqlstate 'PT409' using message='stale'; end if;
  if not exists(select from public.medar_prom_catalog_categories where id=p_category) then
    raise sqlstate 'PT422' using message='invalid category';
  end if;
  select * into strict o from public.medar_products where id=p_id for update;
  changed := (o.name,o.description,o.price_kop,item.category_id,item.image_urls)
    is distinct from (p_name,p_description,p_price,p_category,p_images);

  update public.medar_products set name=p_name,description=p_description,price_kop=p_price,published=p_published where id=p_id;
  update public.medar_prom_catalog_products set category_id=p_category,image_urls=p_images,
    admin_edited=admin_edited or changed, revision=revision+1 where product_id=p_id;
  return public.medar_products_admin_row_v1(p_id);
end
$$;

notify pgrst,'reload schema';
commit;
