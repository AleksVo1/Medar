-- Disposable checks for the vault schema; all fixture records roll back.
begin;
set local plpgsql.check_asserts=on;
do $$
begin
 assert (select count(*)=2 and count(envelope)=0 and min(revision)=1 from public.medar_payment_credentials);
 assert not has_table_privilege('anon','public.medar_payment_credentials','select');
 assert not has_table_privilege('authenticated','public.medar_payment_credentials','select');
 assert not has_table_privilege('authenticated','public.medar_payment_credentials','update');
 assert has_column_privilege('service_role','public.medar_payment_credentials','envelope','update');
 assert not has_column_privilege('service_role','public.medar_payment_credentials','provider','update');
 assert not has_table_privilege('service_role','public.medar_payment_credentials','insert');
 assert not has_table_privilege('service_role','public.medar_payment_credentials','delete');
 begin
   update public.medar_payment_credentials set revision=2,envelope='synthetic-plaintext' where provider='hutko';
   raise exception 'accepted plaintext-shaped fixture';
 exception when check_violation then null;
 end;
 update public.medar_payment_credentials set revision=2,envelope=null where provider='hutko' and revision=1;
 assert found;
 update public.medar_payment_credentials set revision=2,envelope=null where provider='hutko' and revision=1;
 assert not found;
 assert (select revision=1 from public.medar_payment_credentials where provider='wayforpay');
end $$;
rollback;
