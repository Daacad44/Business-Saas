# ADR-0007: Inventory engine — cost layers, tracking allocations, counts

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-24
- **Responsible reviewer:** to be assigned

## Context
Blueprint Phase 3 (sections 6.3, 6.4, 6.12, 12) asks for an immutable
movement ledger with reconcilable balances, FIFO and weighted-average
valuation, batch, expiry and serial tracking, bundles, reservations and
stock counts. Before this phase, cost was one moving average per product,
batch quantities were typed in by hand, and nothing checked the balances.

## Decision
1. **One entry point.** Every stock change goes through `applyStockMovement`,
   under a per-line advisory lock. In the same transaction it writes the
   movement, the balance, the cost layer (receipt) or layer consumption
   (issue), and the batch or serial allocations.
2. **Cost layers.** Each receipt opens a layer. An issue is costed by the
   business's method: FIFO takes each unit at its own layer's cost; weighted
   average takes the line's average and re-values the open layers. The issue
   that empties a line takes exactly what is left, so zero stock is worth
   zero. The cost is stored on the movement; the sale's cost snapshot is
   copied from it.
3. **The method is fixed after the first stock movement.** Changing it later
   would cost old and new issues on different bases (blueprint 12.4: "applied
   consistently"). A business that needs to change it must start a new
   business.
4. **Batches and serials are projections.** `inventory_movement_allocations`
   records which batch or serial each movement touched. Batch quantity and
   serial status are derived from it, never typed in. Tracking can change
   only while the product has no stock, so the invariants hold from the
   first unit.
5. **Issues pick batches first-expiry-first-out.** Sales never take expired
   batches; adjustments and supplier returns may. Returns go back into the
   batches the original movement used.
6. **Bundles hold no stock.** Selling a bundle line writes one SALE_OUT per
   part, referenced to the sale item (`SALE_BUNDLE_ITEM`); a return reverses
   the same share of each part at the cost it left with. Serial-tracked
   products cannot be parts.
7. **Stock counts post against the system quantity at posting time**, not
   at opening. A sale made while the shelf is being counted is then not
   subtracted twice. This assumes the shelf is counted after the movements
   that happened before posting; the count sheet says so.
8. **Reconciliation only reports.** Seven invariant checks (ledger,
   negative stock, batches, batch lines, serial lines, cost layers,
   reservations) run nightly in the worker and on demand. They never correct
   stock; corrections go through adjustments so they are audited.

## Alternatives considered
- Per-product average cost (the previous model): one cost across all
  warehouses, no FIFO, and in-transit stock had no cost.
- Batch quantity as its own editable field: drifts from the ledger.
- Counts against the snapshot at opening: wrong whenever stock moves
  during the count.
- Auto-correcting reconciliation: would hide the cause of a mismatch.

## Consequences
- Migration `20261224090000` gives each existing stock line one opening
  layer at its current reference cost, moves barcodes into
  `product_barcodes`, and replaces typed batch quantities with the ledger
  figure (before this phase they were never stock).
- Existing barcodes that clash (a variant reusing its product's code) stay on
  the product; the variant's old `barcode` column keeps the value but
  scanning resolves to the product.
- Stock per bin (warehouse location) is not tracked yet: locations exist
  as master data only.
