-- Requires 017. Adds optional warehouse values without backfilling existing products.
begin;
alter table public.medar_prom_catalog_products
  add column if not exists stock_quantity_milli integer check (stock_quantity_milli between 0 and 1000000000),
  add column if not exists purchase_cost_minor integer check (purchase_cost_minor between 0 and 100000000);

create or replace function public.medar_products_admin_row_v2(p_id text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select public.medar_products_admin_row_v1(m.product_id) || jsonb_build_object(
    'stockQuantityMilli',m.stock_quantity_milli,'costMinor',m.purchase_cost_minor)
  from public.medar_prom_catalog_products m where m.product_id=p_id and m.archived_at is null;
$$;

create or replace function public.medar_products_admin_list_v2() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'categories',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'parentId',c.parent_id,
      'name',c.name) order by c.id collate "C") from public.medar_prom_catalog_categories c),'[]'::jsonb),
    'products',coalesce((select jsonb_agg(public.medar_products_admin_row_v2(m.product_id)
      order by m.product_id collate "C")
      from public.medar_prom_catalog_products m where m.archived_at is null),'[]'::jsonb));
$$;

create or replace function public.medar_product_admin_save_v2(
  p_id text,p_revision integer,p_name text,p_description text,p_price integer,
  p_category text,p_images jsonb,p_published boolean,p_stock_milli integer,p_cost_minor integer
) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  saved jsonb;
begin
  if p_stock_milli not between 0 and 1000000000 or p_cost_minor not between 0 and 100000000 then
    raise sqlstate 'PT400' using message='invalid inventory';
  end if;
  -- v1 serializes on the same product revision and leaves these fields untouched.
  saved := public.medar_product_admin_save_v1(
    p_id,p_revision,p_name,p_description,p_price,p_category,p_images,p_published);
  if saved->>'salesUnit'='piece' and p_stock_milli % 1000 <> 0 then
    raise sqlstate 'PT400' using message='invalid unit quantity';
  end if;
  update public.medar_prom_catalog_products set
    stock_quantity_milli=p_stock_milli, purchase_cost_minor=p_cost_minor where product_id=p_id;
  return saved || jsonb_build_object('stockQuantityMilli',p_stock_milli,'costMinor',p_cost_minor);
end;
$$;

revoke all on function public.medar_products_admin_row_v2(text),public.medar_products_admin_list_v2(),
  public.medar_product_admin_save_v2(text,integer,text,text,integer,text,jsonb,boolean,integer,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.medar_products_admin_list_v2(),
  public.medar_product_admin_save_v2(text,integer,text,text,integer,text,jsonb,boolean,integer,integer)
  to service_role;
-- Import must not reinterpret existing 100 g/kg/piece stock or unit costs.
create or replace function public.medar_preserve_stock_unit_v1() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.stock_quantity_milli is not null or old.purchase_cost_minor is not null then
    new.sales_unit := old.sales_unit;
    new.declared_sales_unit := old.declared_sales_unit;
  end if;
  return new;
end;
$$;
revoke all on function public.medar_preserve_stock_unit_v1() from public, anon, authenticated, service_role;
create or replace trigger medar_preserve_stock_unit_before_update
  before update of sales_unit, declared_sales_unit on public.medar_prom_catalog_products
  for each row execute function public.medar_preserve_stock_unit_v1();
notify pgrst, 'reload schema';
commit;
