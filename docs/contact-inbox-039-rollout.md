# Shared contact inbox 039

Contact submissions are stored in one private store inbox. The browser receives
an acknowledgement only. The list returns date/topic and an opaque staff row
identifier; only opening one message returns the associated name, reply contact
and message to verified owner/seller roles. No legacy browser data, Checkout,
CRM orders, notifications or automatic customer records are changed.

## Read-only production preflight

1. Confirm the intended Supabase project and deployed Medar revision. Keep
   `MEDAR_CONTACT_ENABLED` absent or set to `false`. Code publication alone
   does not enable the form or the admin inbox.
2. Run the schema-only query below in Supabase SQL Editor. Migration 039 is
   standalone on Supabase PostgreSQL (tested on 17.12); it needs the `public`
   schema, `gen_random_uuid()`, and Supabase's `anon`, `authenticated`, and
   `service_role` roles, not migrations 036–038 or any catalog/order tables.
   If any 039 object is present but the result is not the complete expected
   state, stop and reconcile the existing schema. Do not rerun blindly.
3. Review existing server settings without exposing values: `SUPABASE_URL`,
   `MEDAR_DB_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`, the canonical HTTPS
   storefront origin, and `MEDAR_OWNER_IDS` / `MEDAR_SELLER_IDS`. The inbox
   reuses the current Admin Supabase session: email-confirmed users must have
   IDs in the appropriate list. An owner must be configured; owner and seller
   lists must not overlap. Remove departed staff through existing access
   management. Anonymous and other authenticated users cannot open the inbox.
   No pickup setting is needed. Verify configured origins/role memberships in
   existing settings, not by exporting secrets, cookies, or user records.
4. If 039 has not been applied, an authorized operator can apply it only after
   the release decision and normal backup/restore check. The migration runs
   in one transaction and creates two tables, an identity sequence, an index
   and three RPCs. Revokes apply only to those newly created objects. It does
   not drop, truncate or update existing business data. The `DELETE` inside
   the new submit RPC prunes only expired technical rate buckets during
   intake; it does not delete inquiries. Repeat the read-only check after an
   approved apply. This runbook does not apply SQL or enable the switch.
5. Only after this check and staffing/privacy review should an authorized
   operator set `MEDAR_CONTACT_ENABLED=true` on the intended Vercel environment
   and redeploy there. That flag enables **both** guest submissions and the
   staff inbox. Unset it or redeploy with `false` to stop submissions and hide
   inbox access; existing rows are not erased. Public calls must not report
   receipt while the feature is disabled or storage is missing.

The endpoint does not log or store raw client IPs; limits use a keyed bucket
from the [Vercel-managed request header](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for).
Missing values share a fallback bucket. Limits are admission controls, not a
privacy or security certification.

## Schema-only verification

This query returns booleans and does not open any contact data:

```sql
with expected_roles as (
 select exists(select 1 from pg_roles where rolname='anon')
    and exists(select 1 from pg_roles where rolname='authenticated')
    and exists(select 1 from pg_roles where rolname='service_role') as ok
), rels as (
 select to_regclass('public.medar_contact_inquiries') as inbox,
        to_regclass('public.medar_contact_limits') as rate_buckets,
        to_regclass('public.medar_contact_inquiries_sequence_no_seq') as seq,
        to_regclass('public.medar_contact_limits_expiry') as expiry_index
), rpcs as (
 select to_regprocedure('public.medar_contact_submit_v1(text,text,text,text,text,text)') as submit,
        to_regprocedure('public.medar_contact_inbox_v1(bigint)') as summary,
        to_regprocedure('public.medar_contact_detail_v1(uuid)') as item
)
select ok and to_regnamespace('public') is not null
          and to_regprocedure('pg_catalog.gen_random_uuid()') is not null as prerequisites,
       inbox is not null as has_inbox, rate_buckets is not null as has_rate_buckets,
       seq is not null as has_sequence, expiry_index is not null as has_expiry_index,
       submit is not null as has_submit, summary is not null as has_summary, item is not null as has_detail,
       case when ok and inbox is not null and rate_buckets is not null and seq is not null then
         (select bool_and(relrowsecurity) from pg_class where oid in (inbox,rate_buckets))
         and not exists (
           select 1 from (values ('anon'),('authenticated'),('service_role')) as roles(name)
           cross join (values (inbox),(rate_buckets)) as tables(rel)
           where has_table_privilege(roles.name,tables.rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              or has_any_column_privilege(roles.name,tables.rel,'SELECT,INSERT,UPDATE,REFERENCES')
              or has_sequence_privilege(roles.name,seq,'USAGE,SELECT,UPDATE')
         ) end as private_tables,
       case when ok and submit is not null and summary is not null and item is not null then
         (select bool_and(prosecdef) from pg_proc where oid in (submit,summary,item))
         and not exists (
           select 1 from (values (submit),(summary),(item)) as routines(fn)
           where not has_function_privilege('service_role',routines.fn,'EXECUTE')
              or has_function_privilege('anon',routines.fn,'EXECUTE')
              or has_function_privilege('authenticated',routines.fn,'EXECUTE')
         ) end as private_rpcs
from expected_roles cross join rels cross join rpcs;
```

Before first apply: `prerequisites = true`, the `has_*` columns are false and
both `private_*` columns are null. After an approved apply: all true. A partial
state or unexpected privilege is a blocker, not a reason to override grants.

## Synthetic verification and retention

- Prefer the embedded PostgreSQL harness `scripts/check-pickup-crm-isolated.mjs`
  and `node --test test/medar-contact.test.js test/medar-contact-storefront.test.js`.
  Use a disposable database and clearly fictional submissions with no real
  contact details. Verify that a separate authorized session can see a new
  message, while list responses omit its name, reply contact, and text.
- If an internal deployed test is explicitly chosen, use an access-restricted
  environment backed by a separate test database. Agree on its end date and
  owner first; switch off the feature at the end. An unpublished link or
  `noindex` is not access control. Do not send test messages to real recipients,
  import old personal data, or enable an accessible public form as a test gate.
- Before actual intake, agree on who checks the inbox, where customers are
  informed of the data use, how long each request is needed after closure, how
  deletion requests and backups are handled, and who owns the review. This
  feature has no automatic inquiry deletion; until an approved cleanup process
  exists, leave actual intake off. No cron, bulk deletion, or data migration is
  included here.
