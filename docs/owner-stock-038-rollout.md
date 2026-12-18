# 038: atomic owner stock snapshot

The staff inventory UI can use a single timestamp for warehouse quantity,
sandbox reservation, simulated issuance and available units for each requested
batch (1–50 canonical product IDs). This SQL reads the existing allocation
ledger; it is not a stock write, fulfillment, reservation, or payment action.
A hidden product's sellable count is null. A missing quantity or non-whole
piece quantity also has no safely displayable sellable count. Exact reserved
and issued counts remain available independently. Archived/missing IDs are
omitted, never changed to zero. This does not introduce a shared timestamp
across multiple requests.

**Dependencies:** 018 (physical stock/revision) and 031 (allocation ledger).
036 and 037 are not required. If 036 is applied later, its persistent holds
already enter the existing 031 allocation function. Without 036, its old
finite hold windows have their existing behavior; 038 does not correct those
orders retroactively.

## Review and apply

1. Apply only after database rollout approval and a recoverable snapshot.
   Use the reviewed file `supabase/migrations/202612180038_owner_stock_snapshot.sql`
   during quiet checkout activity. It adds one read function with limited
   grants, not a table, data backfill, or new index.
2. Read-only prerequisite / post-apply verification (returns booleans, no
   product or customer records):

   ```sql
   with checks as (
     select to_regprocedure('public.medar_sandbox_allocation_v1(text,integer,timestamp with time zone)') as allocator,
            to_regprocedure('public.medar_products_admin_list_v2()') as inventory,
            to_regprocedure('public.medar_products_stock_snapshot_v1(text[])') as snapshot
   )
   select allocator is not null as has_031, inventory is not null as has_018,
          snapshot is not null as has_038,
          case when snapshot is not null then
             has_function_privilege('service_role',snapshot,'EXECUTE')
             and not has_function_privilege('anon',snapshot,'EXECUTE')
             and not has_function_privilege('authenticated',snapshot,'EXECUTE') end as private_rpc
   from checks;
   ```

   Before first apply: true, true, false, null; after: true for all four.
   Do not rerun blindly if the function or unexpected grants already exist.
3. Deploy the reviewed application changes only when authorized, and keep the
   existing CRM sandbox gates. Auto-fallback is limited to the exact missing
   RPC response (PostgREST code `PGRST202`). Other errors do not assert fresh
   availability. No new secrets, permissions, or flags are required; this
   does not enable CRM, checkout or any carrier. The seller and storefront
   contracts do not change.
4. In the disposable test database, exercise zero, unknown, hidden, expired
   leases, issued, overcommitted, and revision mismatch without live orders,
   payments, or personal data. Verify that no seller can request the owner
   snapshot. Use `node --test test/medar-owner-stock.test.js` and the embedded
   PostgreSQL harness `scripts/check-pickup-crm-isolated.mjs`.
