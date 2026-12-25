# ADR-0008: Sales and POS — one sale recorder, cash drawers, offline sync

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-25
- **Responsible reviewer:** to be assigned

## Context
Blueprint Phase 4 (sections 6.6, 6.7, 17.3, 18) asks for sales orders,
invoices, POS, cashier sessions, receipts, discounts, payments, returns and
the foundation of an offline transaction queue, with the acceptance
criterion: *sales generate correct stock and financial effects without
duplicate processing*. Before this phase every sale was either paid in full
in cash or put fully on account, the till had no drawer, and a sale existed
only once the server answered.

## Decision
1. **One sale recorder.** `modules/sales/application/sale-recorder.ts` is the
   only code that writes a sale. Back office, POS checkout, offline sync and
   sales-order fulfilment all call it, so stock movements, invoice, payments,
   debt and audit are the same whichever screen sold the goods. The back
   office keeps its old contract (`settle: legacy`).
2. **Prices come from the server.** The till sends the price it showed. A
   mismatch refuses the sale with `409 PRICE_CHANGED` instead of charging a
   different amount. Only two prices can override the catalogue: a confirmed
   quotation's, and an offline price a manager accepted.
3. **Split payments.** Each tender is a `payments` row. Only cash gives
   change; card, mobile money (EVC Plus, ZAAD, SAHAL) and transfers may not
   exceed the total. Anything short goes on the customer's account as a
   partly paid debt, under the usual credit check.
4. **Refunds are payments too.** `payments.kind` is `RECEIPT` or `REFUND`. A
   return that gives money back writes a `REFUND`; reports count receipts as
   sales and net refunds off cash collected.
5. **Cash drawers.** A `cashier_session` belongs to one till and one cashier;
   at most one is open per till and per cashier (advisory locks, not partial
   unique indexes, which Prisma 6 cannot describe). Closing records float,
   expected cash (float + cash received − cash refunded), counted cash and
   the difference.
6. **Receipts are snapshots.** `receipts.snapshot` keeps what was printed, so
   a reprint is identical; every print is counted and reprints are audited.
7. **Discount limit.** `business_settings.max_discount_percent` caps the
   discount, as a percent of the subtotal, for users without
   `pos.discount_override`. Null means no limit, which keeps old behaviour.
8. **Sales orders.** QUOTATION → CONFIRMED → FULFILLED, or CANCELLED.
   Confirming reserves stock (Phase 3 reservations); fulfilment consumes the
   reservations and records the sale at the quoted prices.
9. **Offline queue.** Each checkout carries a device-generated
   `clientTransactionId`, unique per business on `sales` and
   `pos_transactions`, so a sale is recorded at most once however often it is
   sent. Offline sales are stored in IndexedDB and sent to `/pos/sync`. A sale
   the server cannot record as made (price changed, stock gone, drawer
   closed, cashier no longer active, setup changed) is kept as a CONFLICT for
   a user with `pos.manage` to ACCEPT, RETRY or REJECT; nothing is
   overwritten silently (blueprint 18.3). Offline sales must be paid in full.

## Consequences
- New permissions `pos.manage` and `pos.discount_override`, granted to
  owner, admin and manager by the reference-data sync at start-up.
- A till must exist and its drawer be opened before the POS screen sells.
- Insufficient stock now has its own error code, `INSUFFICIENT_STOCK`
  (still HTTP 409).
- Not yet in this phase: payment provider integrations (Phase 8), payment
  reversal, and a fuller offline catalogue with images.
