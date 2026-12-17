begin;
do $test$
begin
  if public.medar_promo_discount_minor('',199) is distinct from 0
      or public.medar_promo_percent('FIXTURE') is not null then raise exception 'default'; end if;
  if has_table_privilege('anon','public.medar_promo_settings','SELECT')
      or has_function_privilege('authenticated','public.medar_promo_percent(text)','EXECUTE') then raise exception 'permissions'; end if;
  update public.medar_promo_settings set code='FIXTURE',enabled=true,percent=15 where id=1;
  if public.medar_promo_discount_minor(' fixture ',199) is distinct from 30
      or public.medar_promo_discount_minor('incorrect',199) is not null then raise exception 'discount'; end if;
  update public.medar_promo_settings set enabled=false where id=1;
  if public.medar_promo_discount_minor('FIXTURE',199) is not null then raise exception 'disabled'; end if;
end $test$;
rollback;
