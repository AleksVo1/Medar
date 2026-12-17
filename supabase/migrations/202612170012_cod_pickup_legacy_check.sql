-- PostgreSQL may give the 008 inline multi-column check a table-level name.
-- 011 installs the new check; remove only the obsolete fee rule, not data.
begin;
do $$
declare old_rule record;
begin
  if not exists (
    select from pg_constraint
    where conrelid='public.medar_cod_tests'::regclass
      and conname='medar_cod_tests_delivery_kop_check'
      and pg_get_constraintdef(oid) like '%pickup%'
  ) then
    raise exception 'Apply 011 before upgrading the pickup fee rule';
  end if;
  for old_rule in
    select conname from pg_constraint
    where conrelid='public.medar_cod_tests'::regclass and contype='c'
      and conname<>'medar_cod_tests_delivery_kop_check'
      and pg_get_constraintdef(oid) like '%delivery_kop%CASE%subtotal_kop%110000%novaposhta%7000%4500%'
      and pg_get_constraintdef(oid) not like '%pickup%'
  loop
    execute format('alter table public.medar_cod_tests drop constraint %I',old_rule.conname);
  end loop;
end
$$;
commit;
