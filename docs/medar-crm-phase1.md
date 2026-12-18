# Medar CRM · Phase 1 verification and rollout

Scope: checkout from Medar's own site, collection in Odesa, the existing seller
Orders screen. No shipping labels, real charges, storefront redesign, external
sales channels, or migration of browser orders. Legacy receipts are not CRM orders.

## Before touching the shared development database

- Confirm the Git commit, preview project/database, and migration prerequisites.
- Use artificial product units, contacts and staff accounts in an empty isolated
  database. Do not copy customer data to the fixture database.
- Verify a restorable backup exists for the database that will be changed. Record
  its time, the expected migration list, and the approved activation scope.
- Keep shared-database activation separate from Git delivery. Without migration
  readiness the existing checkout must continue without falsely promising a CRM record.

## Acceptance on a matched build

1. From a guest browser, order two pickup items from ten units priced at ₴480.
   In a separate seller browser the same reference and ₴960 total are visible.
   Inventory: 10 on hand, 2 reserved, 8 sellable in that isolated test ledger.
2. Repeat the exact request after an interrupted response: same reference, one
   order and one reservation. A changed cart is not a replay of that request.
3. Cancel a held order twice: both units become available only once. In a separate
   test move the order to ready and issue it twice: only one inventory movement.
4. Ensure two shoppers cannot both claim the last unit. An unsubmitted cart must
   not block stock; any unconfirmed checkout reservation must expire after at most
   fifteen minutes without renewal on refresh or retry.
5. Verify guest access cannot read the staff queue, and an authorized seller can
   act without access to owner-only payment configuration or costs.
6. Verify the two flows at desktop width and at 320 and 390 px. Check that legacy
   card and non-pickup checkout retain their existing behavior, and sandbox amounts
   never enter ordinary revenue or affect physical stock.

## Rollout and stop conditions

Keep `MEDAR_CRM_PICKUP_ENABLED` unset on a code-only deployment. Opt in only for
an isolated sandbox with the verified migrations `202612180028_pickup_crm.sql`
and `202612180029_checkout_hold_windows.sql`, in that order, and artificial contacts. Leave
real payment and dispatch disabled. `MEDAR_CRM_PICKUP_DISABLED=true` pauses CRM
pickup creation and staff transitions in an opted-in build without dropping its
tables or order records. Card reconciliation and staff reads continue. Do not
remove opt-in while bounded card attempts remain unresolved. Pre-cutover card
attempts retain their original terms. The hosted provider needs a dedicated
sandbox smoke before enabling any real payment workflow.
Check that existing sandbox availability stays as expected before opt-in, and
that staff can still reconcile recorded orders with new writes paused.

Stop on duplicate reservations/orders, missing staff data, negative inventory,
unapproved disclosure, or a real charge/dispatch. Disable the new route for new
checkouts or restore the previous application version without reverting or
deleting accepted records. Reconcile open holds before re-enabling. A successful
build or deployment is not proof that the migration or two-device flow passed.

## Visible card reservation

For newly created timed sandbox card attempts, Medar shows the database deadline
on its payment status page before opening the hosted form. Browsing or editing the
cart and already-placed pickup orders have no payment countdown. Expiry hides
the pay link but does not replace provider reconciliation or mark an order paid.
Migration 030 is an additive, read-only receipt-window function for restoring the
same deadline after resume/retry when no local timer snapshot remains; it does
not change the deadline, inventory, orders, or payment settings.

## Draft reserve and available stock

The test site's available stock is projected from the same sandbox allocation
ledger for the storefront and staff view. The staff input for physical stock is
not overwritten by sandbox activity. This display is also compatible with the
previous pickup-stock projection, without a draft migration.

To enable the pre-submit shared-cart timer, apply 031 after 028–030 in the
sandbox database, add `MEDAR_CRM_DRAFTS_ENABLED=true` in Vercel next to the
existing sandbox CRM flag, and redeploy. The new flag remains off until both
code and schema are ready. Use synthetic contacts only. Verify the database
deadline survives reload and a completed pickup remains reserved after draft
expiry, then verify that cancellation returns the available quantity on both
screens. Turn the draft flag off to stop new draft reservations without
deleting any orders; outstanding leases expire automatically.
