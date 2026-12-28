# API Blueprint

Base: `/api/v1`


## Conventions (Daljir One)

- Success: `{ "success": true, "data": ..., "meta"?: { "page", "limit", "total" } }`. Error: `{ "success": false, "error": { "code", "message", "details"? } }`.
- Lists take `page` and `limit` (the older name `pageSize` still works).
- Every response carries `X-Correlation-Id`; the same id is in the logs and the audit log.
- `Idempotency-Key` is accepted by every POST that moves money or stock (ADR-0005).
- 402 `SUBSCRIPTION_INACTIVE` / `PLAN_LIMIT_REACHED`; 403 `MODULE_DISABLED`.
- Added: `GET /business-templates`, `GET /subscriptions/current`, `POST /auth/password/forgot|reset`, `GET /auth/sessions`, `DELETE /auth/sessions/:id`, `GET|POST /admin/subscription-plans`, `POST /admin/businesses/:id/subscription`.

## Conventions

These conventions apply across every domain below and are established by
the shipped implementation, not by design intent alone. See
`docs/04-API/transactional-invariants.md` for the full transactional
reasoning behind several of these.

- **Response envelope**: every response is `{ data, error, meta }`. Success
  responses set `error: null`; error responses set `data: null` and
  `error: { code, message, details }`.
- **Money and quantity are STRINGS.** Every money field (prices, totals,
  balances, payments) is serialized to a string with exactly **2 decimal
  places** (`Decimal.toFixed(2)`); every quantity field is serialized to a
  string with exactly **3 decimal places** (`Decimal.toFixed(3)`). This is
  deliberate, to preserve `Prisma.Decimal` precision across the JSON
  boundary — do not parse these fields as JavaScript `number` for further
  money/quantity arithmetic client-side without re-parsing as a decimal
  type.
- **Cross-tenant access → 404, never 403.** Any id (`:id` path param or a
  body field like `customerId`, `productId`, `warehouseId`, …) that
  resolves to a row belonging to a *different* business is treated
  identically to an id that doesn't exist: the response is **404
  NOT_FOUND**. **403 FORBIDDEN** is reserved for "you lack the permission
  key required for this action," never for "this id belongs to someone
  else." This prevents resource-existence enumeration across tenants and
  is applied uniformly by every domain read in this audit.
- **Pagination — two conventions coexist:**
  - Inventory, Sales, Customers/Debts, Purchases/Expenses, Automation, and
    Notifications use `page` / `pageSize` (default `pageSize=20`, max
    `pageSize=100`). Response `meta` is
    `{ page, pageSize, total, totalPages }`.
  - **Reports** uses `page` / `limit` instead (default `limit=50`, max
    `limit=200`, max `page=10000`). Response `meta` is
    `{ page, limit, total, totalPages }`. See the Reports section below —
    this inconsistency is real in the shipped code, not a typo in this
    document.
- **Report date ranges**: `startDate`/`endDate` query params are **both
  inclusive**. Omitting either or both defaults to a rolling 30-day window
  ending "now" (some reports use a different default window — noted per
  endpoint). Abuse limits, enforced by Zod and rejected with **422
  UNPROCESSABLE_ENTITY** (not the API-wide default of 400 for validation
  errors — the Reports module deliberately opts out of the shared
  ZodError→400 handler; see `reports/lib/validate.ts`):
  - Maximum date range: **366 days**. `startDate` after `endDate`, or a
    range exceeding 366 days, is rejected with 422.
  - Maximum `limit`: **200** (default **50**).
  - Maximum `page`: **10000**.
  - Maximum top-N (`/reports/sales/top-products`'s `limit`): **100**
    (default 10).
- **Error codes used throughout**: `401 UNAUTHORIZED` (no/invalid session),
  `403 FORBIDDEN` (missing permission), `404 NOT_FOUND` (id not resolvable
  for this tenant), `409 CONFLICT` (business-rule violation — duplicate
  unique field, insufficient stock, overpayment, invalid state transition),
  `422 UNPROCESSABLE_ENTITY` (Reports module query validation only — every
  other module's Zod validation failures surface as `400 VALIDATION_ERROR`
  via the shared error handler).

## Auth
POST /auth/register
POST /auth/login
POST /auth/logout
POST /auth/refresh
GET  /auth/me
PATCH /auth/me                # own fullName and phone (phone "" clears it); returns the session
GET  /auth/providers           # { google, passwordReset }: which sign-in options are switched on
GET  /auth/google/start        # ?next=/path&invite=token → 303 to Google (state, nonce, PKCE in a 10-minute cookie)
GET  /auth/google/callback     # Google returns here → signs in, 303 to WEB_ORIGIN (/onboarding for new people), or /login?error=
POST /auth/password/forgot     # 202 always for any address; 503 EMAIL_NOT_CONFIGURED when no email provider is set

## Businesses
GET /businesses/current
PATCH /businesses/current
GET /businesses/name-available?name=   # signed in: { available } (names are unique, ADR-0015)
GET /businesses/current/summary   # any member: counts of active branches, warehouses, members, products, customers, suppliers, and the plan
GET /businesses/current/settings
PATCH /businesses/current/settings

## Users & RBAC
GET /users
POST /users/invite
PATCH /users/:id
DELETE /users/:id
GET /roles
POST /roles
PATCH /roles/:id
GET /permissions

---

## Phase 2 — Inventory

Source verified: `apps/api/src/modules/inventory/*` on
`cursor/api-inventory-95e7`. Mounted in `app.ts` as:
`/units`, `/categories`, `/products` (+ nested variants),
`/batches`, `/inventory/stock-levels`, `/inventory/movements`,
`/inventory/adjustments`, `/inventory/transfers`.

> **Discrepancy vs. the previous version of this document**: the old
> blueprint listed `GET /inventory`, `GET /inventory/movements`,
> `POST /inventory/adjustments`, `POST /inventory/transfers`,
> `POST /inventory/transfers/:id/receive` under a flat `/inventory` prefix,
> and `POST /products/import` under Products. Neither `GET /inventory` nor
> `POST /products/import` exist in the shipped route files. The real mount
> points are `/inventory/stock-levels`, `/inventory/movements`,
> `/inventory/adjustments`, `/inventory/transfers` (matching the old doc for
> the last three) and there is no bulk product import endpoint.

### Units

| Method | Path | Permission |
|---|---|---|
| GET | `/units` | `inventory.read` |
| GET | `/units/:id` | `inventory.read` |
| POST | `/units` | `inventory.create` |
| PATCH | `/units/:id` | `inventory.create` |
| DELETE | `/units/:id` | `inventory.create` |

- `POST`/`PATCH` body: `createUnitSchema` / `updateUnitSchema` —
  `{ name: string (1-60), symbol: string (1-16) }`, both optional on
  update.
- `symbol` is unique per business (`businessId_symbol`); a duplicate is
  **409**.
- `DELETE` is a hard delete but is rejected **409** if any `Product`
  references the unit (`Product.unitId`). Response on success:
  `{ ok: true }`.
- Response shape: the raw `Unit` row (`id`, `businessId`, `name`, `symbol`,
  timestamps) — no money/quantity fields, so no string-serialization
  applies.
- Errors: 401, 403, 404 (`Unit not found`), 409 (duplicate symbol / unit in
  use).

### Categories

| Method | Path | Permission |
|---|---|---|
| GET | `/categories` | `inventory.read` |
| GET | `/categories/:id` | `inventory.read` |
| POST | `/categories` | `inventory.create` |
| PATCH | `/categories/:id` | `inventory.create` |
| DELETE | `/categories/:id` | `inventory.create` |

- `POST` body: `createCategorySchema` —
  `{ name: string (1-120), parentId?: string, description?: string (max 240) }`.
- `PATCH` body: `updateCategorySchema` — all fields optional,
  `parentId`/`description` nullable, plus `status?: "ACTIVE" | "ARCHIVED"`.
- `DELETE` is a hard delete, rejected **409** if the category has any child
  category or any `Product` referencing it. Response: `{ ok: true }`.
- Errors: 401, 403, 404 (`Category not found`), 409 (has children/products).

### Products

| Method | Path | Permission |
|---|---|---|
| GET | `/products` | any of `inventory.read`, `sales.create`, `sales.update` (`costPrice` is `null` without `inventory.read`) |
| GET | `/products/:id` | same as `GET /products` |
| POST | `/products` | `inventory.create` |
| PATCH | `/products/:id` | `inventory.create` |
| DELETE | `/products/:id` | `inventory.create` |

- `GET /products` query params: `page`, `pageSize`, `search` (matches
  `name`/`sku`/`barcode`, case-insensitive), `categoryId`, `status`,
  `sortBy` (one of `name`, `sku`, `createdAt`, `sellingPrice`, `costPrice`;
  falls back to `createdAt`), `sortDir` (`asc`/`desc`, default `desc`).
- `POST` body: `createProductSchema` —
  `{ categoryId?, unitId?, name (1-160), sku (1-64), barcode?, description?, costPrice: money ≥ 0 (default 0), sellingPrice: money > 0, taxRate: 0-100 (default 0), trackStock: boolean (default true), hasVariants: boolean (default false), lowStockThreshold?: quantity ≥ 0 }`.
  `categoryId`/`unitId`, if provided, must resolve within the tenant (404
  otherwise). `sku` and `barcode` are each unique per business — duplicate
  is **409**.
- `PATCH` body: `updateProductSchema` — same fields, all optional,
  `categoryId`/`unitId`/`barcode`/`description`/`lowStockThreshold`
  nullable, plus `status?: "ACTIVE" | "ARCHIVED"`.
- `DELETE` is a **soft delete**: sets `status = ARCHIVED` and returns the
  archived product (200), not a hard delete — there is no
  `products.count` guard here because archiving, unlike deleting a unit or
  category, does not orphan anything.
- Response shape (`serializeProduct` in `mappers.ts`): raw `Product` row
  with `costPrice`, `sellingPrice`, `taxRate`, `lowStockThreshold`
  serialized as money strings (`lowStockThreshold` is a quantity
  conceptually but is serialized through the same `decimalToString`
  helper, i.e. no fixed decimal-place truncation is applied to it
  specifically — verify before relying on a fixed precision for this one
  field; **flagged as unverified precision** since `decimalToString` calls
  bare `.toString()`, not `.toFixed(2)`/`.toFixed(3)`).
- Errors: 401, 403, 404 (product/category/unit not found), 409 (duplicate
  sku/barcode).

### Product Variants (nested under Products)

| Method | Path | Permission |
|---|---|---|
| GET | `/products/:productId/variants` | same as `GET /products` |
| GET | `/products/:productId/variants/:id` | same as `GET /products` |
| POST | `/products/:productId/variants` | `inventory.create` |
| PATCH | `/products/:productId/variants/:id` | `inventory.create` |
| DELETE | `/products/:productId/variants/:id` | `inventory.create` |

- `POST` body: `createProductVariantSchema` —
  `{ name (1-160), sku (1-64), barcode?, costPrice: money ≥ 0 (default 0), sellingPrice: money > 0, attributes?: object (default {}) }`.
  (`productId` is taken from the URL, not the body — a body `productId`
  that doesn't match the URL is rejected **400**.) `sku`/`barcode` unique
  per business, scoped across all variants (not per-product) — duplicate
  is **409**. Creating the first variant on a product auto-sets
  `Product.hasVariants = true`.
- `PATCH` body: `updateProductVariantSchema` — all optional, plus
  `status?: "ACTIVE" | "ARCHIVED"`.
- `DELETE` is a soft delete (`status = ARCHIVED`), like Products.
- Response shape (`serializeVariant`): `costPrice`/`sellingPrice` as money
  strings (`.toString()`, same unverified-precision caveat as Products
  above).
- Errors: 401, 403, 404 (product or variant not found), 409 (duplicate
  sku/barcode).

### Batches

| Method | Path | Permission |
|---|---|---|
| GET | `/batches` | `inventory.read` |
| GET | `/batches/:id` | `inventory.read` |
| POST | `/batches` | `inventory.create` |

- `GET /batches` query params: `page`, `pageSize`, `warehouseId`,
  `productId`, `expiringBefore` (ISO date). Sorted by `expiryDate` asc,
  then `createdAt` desc.
- `POST` body: `createBatchSchema` —
  `{ warehouseId, productId, variantId?, batchNumber (1-64), expiryDate?: date, quantity: quantity ≥ 0 (default 0), costPrice?: money }`.
  `warehouseId`/`productId`/`variantId` re-resolved against the tenant.
  `(businessId, warehouseId, productId, variantId, batchNumber)` must be
  unique — duplicate is **409**.
- **Batches are metadata only** — creating a `Batch` does **not** call
  `applyStockMovement` and does not affect `StockLevel`. There is no
  observed code path linking `Batch.quantity` back to the stock ledger; it
  is tracked independently (e.g. for expiry reporting). Treat this as a
  separate concern from stock-on-hand, not a source of truth for it.
- Response shape: `quantity` and `costPrice` as money/quantity strings.
- Errors: 401, 403, 404 (warehouse/product/variant not found), 409
  (duplicate batch number for this product+warehouse+variant).

### Stock Levels (read-only)

| Method | Path | Permission |
|---|---|---|
| GET | `/inventory/stock-levels` | `inventory.read` |
| GET | `/inventory/stock-levels/low-stock` | `inventory.read` |
| GET | `/inventory/stock-levels/valuation` | `inventory.read` |

- `GET /inventory/stock-levels` query: `page`, `pageSize`, `warehouseId`,
  `productId`. Response items: `quantity`, `reservedQuantity`,
  `reorderLevel` as strings (`serializeStockLevel`).
- `GET /inventory/stock-levels/low-stock` query: `page`, `pageSize`,
  `warehouseId`. Only products with `trackStock = true` and a non-null
  `lowStockThreshold` participate; comparison is done in application code
  with `Prisma.Decimal`, never SQL, because threshold and quantity live on
  different tables. Each item is augmented with a nested `product: { id, name, sku, lowStockThreshold }`.
- `GET /inventory/stock-levels/valuation` query: `warehouseId?`. Response:
  `{ totalValue: string, byWarehouse: [{ warehouseId, value: string }] }`.
  Valuation = `SUM(quantity * unitCost)` where `unitCost` prefers the
  variant's `costPrice` and falls back to the product's `costPrice` — all
  `Prisma.Decimal` arithmetic, values `.toFixed(2)`.
- Errors: 401, 403.

### Stock Movements — the ledger (read-only)

| Method | Path | Permission |
|---|---|---|
| GET | `/inventory/movements` | `inventory.read` |
| GET | `/inventory/movements/:id` | `inventory.read` |

- **There is no `POST` route on this router**, by design — see
  `docs/04-API/transactional-invariants.md` §1. Every `StockMovement` is
  created by `applyStockMovement`, invoked only from within the
  adjustments/transfers/sales/purchases/returns transactions.
- `GET /inventory/movements` query: `page`, `pageSize`, `warehouseId`,
  `productId`, `variantId`, `type` (one of `PURCHASE_IN`, `SALE_OUT`,
  `ADJUSTMENT_IN`, `ADJUSTMENT_OUT`, `TRANSFER_IN`, `TRANSFER_OUT`,
  `RETURN_IN`, `RETURN_OUT`, `OPENING_BALANCE`), `referenceType`,
  `referenceId`, `from`/`to` (created-at date range).
- Response items: `quantity` (signed, string) and `unitCost` (string or
  `null`) via `serializeMovement`.
- Errors: 401, 403, 404 (`Stock movement not found`).

### Stock Adjustments

| Method | Path | Permission |
|---|---|---|
| GET | `/inventory/adjustments` | `inventory.read` |
| GET | `/inventory/adjustments/:id` | `inventory.read` |
| POST | `/inventory/adjustments` | `inventory.adjust` |

- `GET` query: `page`, `pageSize`, `warehouseId`, `reason` (one of
  `DAMAGE`, `THEFT`, `EXPIRY`, `RECOUNT`, `OTHER`).
- `POST` body: `createStockAdjustmentSchema` —
  `{ warehouseId, reason, reference?: string (max 64), notes?: string (max 500), items: [{ productId, variantId?, quantityDelta: number ≠ 0, unitCost?: money }] (min 1) }`.
  `quantityDelta` may be positive or negative; sign determines
  `ADJUSTMENT_IN` vs `ADJUSTMENT_OUT`. `warehouseId` and every
  `productId`/`variantId` are re-resolved against the tenant before any
  write (404 otherwise).
- Transactionally: creates the `StockAdjustment` row
  (`status: APPLIED`), then for each item calls `applyStockMovement`
  followed by creating a `StockAdjustmentItem` with `movementId` set —
  never a bare adjustment line. Writes an `AuditLog` row.
  A negative-driving adjustment is rejected **409** by
  `applyStockMovement` itself (see invariants doc §1) before any partial
  write is committed.
- Response: the created adjustment with `items` (each item's
  `quantityDelta`/`unitCost` as strings via `serializeAdjustmentItem`),
  status 201.
- Errors: 401, 403, 404 (warehouse/product/variant not found), 409 (would
  drive stock negative).

### Stock Transfers

| Method | Path | Permission |
|---|---|---|
| GET | `/inventory/transfers` | `inventory.read` |
| GET | `/inventory/transfers/:id` | `inventory.read` |
| POST | `/inventory/transfers` | `inventory.transfer` |
| POST | `/inventory/transfers/:id/receive` | `inventory.transfer` |

- `GET` query: `page`, `pageSize`, `warehouseId` (matches either leg via
  `OR`), `status` (`PENDING`/`IN_TRANSIT`/`COMPLETED`/`CANCELLED`).
- `POST /inventory/transfers` body: `createStockTransferSchema` —
  `{ fromWarehouseId, toWarehouseId (must differ — 400 otherwise), reference?, notes?, items: [{ productId, variantId?, quantity: positive number }] (min 1) }`.
  Creates the `StockTransfer` (`status: IN_TRANSIT`) and, for every item,
  runs `assertSufficientStock` then `applyStockMovement`
  (`TRANSFER_OUT`, negative) against `fromWarehouseId` **immediately on
  dispatch** — stock is decremented at creation time, not at receive time.
  Each `StockTransferItem.outboundMovementId` is set.
- `POST /inventory/transfers/:id/receive` body: `receiveStockTransferSchema` —
  `{ notes?: string (max 500) }`. Rejected **409** unless the transfer's
  `status` is currently `IN_TRANSIT` (idempotent against double-receive —
  a transfer already `COMPLETED` or `CANCELLED` cannot be received again).
  For every item without an existing `inboundMovementId`, applies a
  `TRANSFER_IN` movement against `toWarehouseId`, then sets
  `status = COMPLETED`, `completedAt = now`.
- Total quantity across both warehouses is conserved once both legs have
  run (out on dispatch, in on receive) — see invariants doc §1.
- Errors: 401, 403, 400 (same source/destination warehouse), 404
  (warehouse/product/variant/transfer not found), 409 (insufficient
  stock at dispatch, or receiving a non-`IN_TRANSIT` transfer).
- Receiving mirrors the dispatch: the inbound movement carries the
  outbound movement's unit cost, and the same batch numbers, expiry dates
  and serial numbers.

---

## Daljir One Phase 3 — Catalog and inventory engine

Design decisions: [ADR-0007](../adr/0007-inventory-engine.md). Money and
stock POST routes below accept `Idempotency-Key`.

### Costing and tracking (applies to every stock-moving endpoint)

- Business setting `inventoryValuationMethod`: `WEIGHTED_AVERAGE` (default)
  or `FIFO`, via `PATCH /businesses/current/settings`. **409** once the
  business has any stock movement.
- Movements now store the cost per unit (4 dp). For issues it is what the
  valuation method took out of stock; `sale_items.costPriceSnapshot` is
  copied from it. `GET /inventory/stock-levels/valuation` and
  `GET /reports/inventory/valuation` value stock from the open cost layers.
- Products have `trackingMethod` (`NONE`/`BATCH`/`SERIAL`), `isBundle`,
  `warrantyMonths`, `brandId`. Tracking, bundle and `trackStock` change only
  while the product has no stock (**409**). A bundle has `trackStock: false`,
  no variants, no tracking.
- Lines of adjustments, transfers, purchases, purchase returns and sales take
  optional tracking fields:
  `batches: [{ batchId? | batchNumber?, expiryDate?, manufactureDate?, quantity }]`,
  `serials: string[]`. Sales returns take `serials` only.
  - Batch products: receipts must name batches summing to the quantity
    (**400** otherwise). Issues may omit them: stock comes from the batch
    that expires first. Sales never take expired batches (**409**).
  - Serial products: whole quantities; every unit named, `serials.length ==
    quantity` (**400**). A serial in stock cannot be received again; a serial
    must be in stock in that warehouse to leave (**409**). Returns accept only
    serials from the original document (**409**).
  - Tracking fields on an untracked product: **400**.
- `POST /batches` needs `inventory.adjust` and a batch-tracked product
  (**409** otherwise). A positive `quantity` posts an `OPENING_BALANCE`
  movement at `costPrice`.
- Selling a bundle issues each part (`referenceType: SALE_BUNDLE_ITEM`,
  `referenceId`: sale item); its cost snapshot is the parts' cost. Returning
  it brings the same share of each part back.

### Catalog — `/catalog`

Read: `inventory.read`, `sales.create` or `sales.update` (cost hidden unless
`inventory.read`). Write: `inventory.create`.

| Method | Path | Notes |
|---|---|---|
| GET | `/catalog/lookup?code=` | Scanned code → `{ code, product, variant, packUnit }`. 404 if unknown or archived. |
| GET/POST | `/catalog/brands` | `{ name, description? }`; names unique (409) |
| PATCH/DELETE | `/catalog/brands/:id` | DELETE archives |
| GET/POST | `/catalog/attributes` | `{ name, sortOrder?, values: string[] }` |
| PATCH/DELETE | `/catalog/attributes/:id` | |
| POST | `/catalog/attributes/:id/values` | `{ value, sortOrder? }` |
| DELETE | `/catalog/attributes/:id/values/:valueId` | |
| GET/POST | `/catalog/products/:productId/barcodes` | `{ code, variantId?, productUnitId? }`. Codes unique across products and variants (409). The first plain code of a product/variant is its primary and fills its `barcode` field. |
| DELETE | `/catalog/products/:productId/barcodes/:id` | |
| GET/POST | `/catalog/products/:productId/images` | `{ url (https), altText?, variantId?, sortOrder?, isPrimary? }`, max 20 |
| DELETE | `/catalog/products/:productId/images/:id` | |
| GET/POST | `/catalog/products/:productId/units` | Pack unit `{ unitId, conversionFactor, sellingPrice? }` |
| DELETE | `/catalog/products/:productId/units/:id` | |
| GET/PUT | `/catalog/products/:productId/bundle-items` | PUT replaces `{ items: [{ productId, variantId?, quantity }] }`. 400: itself, a bundle, serial-tracked, duplicate, variant missing. 409 if the product is not a bundle. |

When a business defines an attribute (e.g. `Size: S, M, L`), variant
`attributes` using that name must use one of its values (**400**).
`GET /products?search=` also matches any barcode of the product.

### Stock counts — `/inventory/counts`

| Method | Path | Permission |
|---|---|---|
| GET | `/inventory/counts` (`status`, `warehouseId`, paging) | `inventory.read` |
| GET | `/inventory/counts/:id` | `inventory.read` |
| POST | `/inventory/counts` `{ warehouseId, productIds?, categoryId?, notes? }` | `inventory.adjust` |
| PATCH | `/inventory/counts/:id/items` `{ items: [{ id, countedQuantity?, countedSerials?, notes? }] }` | `inventory.adjust` |
| POST | `/inventory/counts/:id/post` | `inventory.adjust` |
| POST | `/inventory/counts/:id/cancel` | `inventory.adjust` |

Opening snapshots one line per stock line (per batch for batch products)
with `expectedQuantity`; numbers `CNT-000001`. Serial lines are counted with
`countedSerials` only (400 for a typed number). Posting needs every line
counted (409) and a `DRAFT` count (409); it writes one `RECOUNT` adjustment
of `counted − system quantity at posting`, stored as `postedSystemQuantity`.
Missing serials are written off; serials found are received.

### Reservations — `/inventory/reservations`

| Method | Path | Permission |
|---|---|---|
| GET | `/inventory/reservations` (`status`, `warehouseId`, `productId`) | `inventory.read` |
| POST | `/inventory/reservations` `{ warehouseId, productId, variantId?, quantity, expiresAt?, referenceType?, referenceId?, notes? }` | `inventory.adjust` |
| POST | `/inventory/reservations/:id/release` | `inventory.adjust` |

409 when more than the available quantity (physical − reserved) is asked,
and when releasing a reservation that is not `ACTIVE`. Sales cannot take
reserved stock. The worker expires reservations past `expiresAt` every five
minutes. `consumeReservation` (module export) is for Phase 4 sales orders.

### Warehouse locations — `/inventory/locations`

GET (`warehouseId`) `inventory.read`; POST `{ warehouseId, parentId?, code,
name, type: ZONE|AISLE|SHELF|BIN }` and PATCH `inventory.create`. Codes
unique per warehouse (409); a parent must be in the same warehouse and the
tree cannot loop (400). Master data only: stock is not yet held per bin.

### Reconciliation — `/inventory/reconciliation`

GET (last 30 runs) `inventory.read`; POST (run now) `inventory.adjust`.
A run is `{ status: OK | MISMATCH, issueCount, issues[], createdAt }`; each
issue is `{ check, warehouseId, productId, variantId, batchId, expected,
actual }` plus names. Checks: `BALANCE_VS_LEDGER`, `NEGATIVE_BALANCE`,
`BATCH_VS_ALLOCATIONS`, `BALANCE_VS_BATCHES`, `BALANCE_VS_SERIALS`,
`BALANCE_VS_COST_LAYERS`, `RESERVED_VS_RESERVATIONS`. Read-only; the worker
runs it nightly at 23:00 UTC (02:00 Mogadishu) for every active business.

---

## Phase 3 — Sales / POS

Source verified: `apps/api/src/modules/sales/*` on `cursor/api-sales-95e7`.
Mounted as `/sales` and `/invoices`.

### Sales

| Method | Path | Permission |
|---|---|---|
| POST | `/sales` | `sales.create` |
| GET | `/sales` | `sales.read` |
| GET | `/sales/:id` | `sales.read` |
| POST | `/sales/:id/return` | `sales.update` |
| POST | `/sales/:id/payment` | `debts.collect` |

> **RBAC gap**: `POST /sales/:id/payment` requires `debts.collect`, not a
> `payments.*` permission — there is no `payments.*` family. See
> `docs/05-RBAC/rbac-matrix.md`.

- `POST /sales` body: `createSaleSchema` —
  `{ branchId, warehouseId, customerId?, type: "CASH" | "CREDIT" (default CASH), items: [{ productId, variantId?, quantity: positive, unitPrice: positive (IGNORED server-side), discountAmount?: money (default 0), taxAmount?: money (default 0, IGNORED server-side) }] (min 1), discountAmount?: money (default 0), notes?, dueDate?: date }`.
  `customerId` and `dueDate` are **required when `type = "CREDIT"`**
  (schema-level `.refine()` — violating this is a 400 `VALIDATION_ERROR`,
  not a 422). Server recomputes `unitPrice`/`costPrice`/`taxRate` from the
  tenant's own catalogue and ignores the client's `unitPrice`/`taxAmount`
  for every line — see transactional-invariants doc §7.
  Full ordered transaction described in transactional-invariants doc §5.1
  (cash) / §5.2 (credit).
- Response (201): serialized sale + `items` + `invoice` + `payment`
  (non-null only for cash) + `debt` (non-null only for credit) +
  `customerBalance` (non-null only for credit).
- `GET /sales` query: `page`, `pageSize`, `branchId`, `warehouseId`,
  `customerId`, `type`, `status`, `search` (matches `saleNumber`),
  `dateFrom`/`dateTo` (on `soldAt`), `sortBy` (one of `soldAt`,
  `createdAt`, `totalAmount`, `saleNumber`; default `soldAt`), `sortOrder`
  (`asc`/`desc`, default `desc`).
- `GET /sales/:id` response: serialized sale + `items` + `invoice` +
  `payments[]` + `debt`.
- `POST /sales/:id/return` body: `createSalesReturnSchema` —
  `{ reason?: string (max 500), items: [{ saleItemId, quantity: positive }] (min 1) }`.
  Each `saleItemId` must belong to this sale (404 otherwise). Return
  quantity (this return + all prior non-cancelled returns against the same
  `SaleItem`) is rejected **409** if it would exceed the originally sold
  quantity. Creates `RETURN_IN` movements (restocking) and a
  `SalesReturn` + `SalesReturnItem` rows, reduces the linked invoice's
  `totalAmount`/`amountPaid`/`amountDue`/`status` (floored at 0), reduces
  the linked debt's `principalAmount`/`outstandingAmount` (floored at 0),
  and recalculates `Customer.currentBalance`. Response (201): serialized
  return + items + updated invoice + updated debt + `customerBalance`.
- `POST /sales/:id/payment` body: `createSalePaymentSchema` —
  `{ amount: positive money, method: "CASH"|"MOBILE_MONEY"|"BANK_TRANSFER"|"CARD"|"CREDIT_NOTE"|"OTHER", reference?, notes?, paidAt?: date }`.
  Rejected **409** if the invoice is already `PAID` or `VOID`, or if
  `amount` exceeds `amountDue`. Full mechanism in transactional-invariants
  doc §5.4. Response (201): `{ payment, invoice, debt, customerBalance }`.
- Errors: 400 (schema `.refine()` failures, e.g. missing `dueDate` for a
  credit sale), 401, 403, 404 (branch/warehouse/customer/product/variant/
  sale/invoice/sale-item not found), 409 (insufficient stock, credit
  ineligible, invoice already paid/void, overpayment, over-return).

### Invoices

| Method | Path | Permission |
|---|---|---|
| GET | `/invoices` | `sales.read` |
| GET | `/invoices/:id` | `sales.read` |
| GET | `/invoices/:id/receipt` | `sales.read` |

- `GET /invoices` query: `page`, `pageSize`, `status`, `customerId`,
  `overdueOnly` (`"true"` → `dueDate < now AND status NOT IN (PAID, VOID)`),
  `search` (matches `invoiceNumber`), `dateFrom`/`dateTo` (on `issuedAt`).
- `GET /invoices/:id` response: serialized invoice + `sale` (with items) +
  `payments[]` + `debt`.
- `GET /invoices/:id/receipt` response:
  `{ business: { id, name }, invoice, sale (with items), customer, payments[] }`
  — a print/receipt-oriented composite view. 404 if the sale itself is
  missing (should not happen given the invariant that every invoice has a
  sale, but the code defends against it explicitly).
- Errors: 401, 403, 404 (invoice/sale not found).

---

## Daljir One Phase 4 — Sales and POS

See ADR-0008. Money and stock POSTs take an `Idempotency-Key`.

### POS (`/api/v1/pos`)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/terminals?includeArchived=` | sales.create or pos.manage | Tills |
| POST | `/terminals` | pos.manage | `{ name, code, branchId, warehouseId }` |
| PATCH | `/terminals/:id` | pos.manage | `{ name?, warehouseId?, status? }`; refused while its drawer is open |
| GET | `/sessions?status=&terminalId=` | sales.create or pos.manage | Own drawers; all with pos.manage |
| GET | `/sessions/current` | sales.create | The caller's open drawer with totals by method, or `null` |
| POST | `/sessions` | sales.create | Open: `{ terminalId, openingFloat }`. 409 if the till or cashier already has one |
| GET | `/sessions/:id` | sales.create or pos.manage | Drawer with `cashInDrawer`, `payments[]` |
| POST | `/sessions/:id/close` | owner of drawer or pos.manage | `{ countedCash, closingNotes? }` → expected, counted, variance |
| GET | `/catalog?terminalId=` | sales.create | Offline catalogue: prices, barcodes, stock hint, discount limit |
| POST | `/checkout` | sales.create | `{ sessionId, clientTransactionId, items[{productId, variantId?, quantity, unitPrice?, discountAmount?, discountPercent?, batches?, serials?}], discountAmount?, discountPercent?, tenders[{method, amount, reference?}], customerId?, dueDate?, notes? }` → sale, invoice, payments, debt, receipt. Same `clientTransactionId` again → 200 with the first sale |
| POST | `/sync` | sales.create | `{ transactions: [checkout + clientCreatedAt] }` (≤100) → per sale `SYNCED`, `CONFLICT` or `REJECTED` |
| GET | `/transactions?status=` | sales.create or pos.manage | Offline sales received |
| POST | `/transactions/:id/resolve` | pos.manage | `{ action: ACCEPT \| RETRY \| REJECT, note? }` |
| GET | `/receipts/:saleId` | sales.read | Receipt snapshot |
| POST | `/receipts/:saleId/print` | sales.read | Counts a print; reprints are audited |
| GET / PUT | `/discount-policy` | read: tills; write: settings.manage | `{ maxDiscountPercent: number \| null }` |

Errors: `PRICE_CHANGED` (409, `details.lines`), `INSUFFICIENT_STOCK` (409),
`SESSION_CLOSED` (409), `DISCOUNT_LIMIT_EXCEEDED` (403).

Payment methods: `CASH, EVC_PLUS, ZAAD, SAHAL, BANK_TRANSFER, CARD, OTHER`
(plus `MOBILE_MONEY`, `CREDIT_NOTE` for older records). Payments carry
`kind: RECEIPT | REFUND`. Statuses add `REVERSED`.

### Sales orders (`/api/v1/sales-orders`)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/?status=&customerId=&search=` | sales.read | Paginated |
| GET | `/:id` | sales.read | With lines |
| POST | `/` | sales.create | Quotation: `{ branchId, warehouseId, customerId?, items[{productId, variantId?, quantity, discountAmount?, discountPercent?}], discountAmount?, discountPercent?, validUntil?, notes? }`. Prices from the catalogue |
| PATCH | `/:id` | sales.create | Quotations only; prices taken again |
| POST | `/:id/confirm` | sales.create | Reserves stock for each stock line. Expired quotations are refused |
| POST | `/:id/fulfil` | sales.create | `{ tenders[], dueDate?, notes? }` → sale at quoted prices (channel `SALES_ORDER`) |
| POST | `/:id/cancel` | sales.update | `{ reason }`; releases reservations |

### Changes to existing endpoints
- `POST /sales/:id/return` accepts `refundMethod?` and `sessionId?`; the
  response has `refund` (a `REFUND` payment) when money is handed back.
- Sales carry `channel`, `sessionId`, `terminalId`, `salesOrderId`,
  `clientTransactionId`.
- Reports: sales by payment method counts receipts only; dashboard cash
  collected is net of refunds.

## Daljir One Phase 5 — Purchasing and CRM

See ADR-0009.

### Purchase requests (`/api/v1/purchase-requests`)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/?status=&mine=` | purchases.read | Paginated |
| GET | `/:id` | purchases.read | With lines and estimated total |
| POST | `/` | purchases.create | `{ warehouseId, neededBy?, notes?, items[{productId, variantId?, quantity, estimatedUnitCost?, notes?}] }` |
| PATCH | `/:id` | purchases.create | Drafts only, by the requester or an approver |
| POST | `/:id/submit` | purchases.create | DRAFT → SUBMITTED |
| POST | `/:id/approve` | purchases.approve | `{ note? }`. Not one's own request without settings.manage |
| POST | `/:id/reject` | purchases.approve | `{ note? }` |
| POST | `/:id/cancel` | purchases.create | Requester or approver |
| POST | `/:id/convert` | purchases.create | `{ supplierId, expectedAt?, costs[{itemId, unitCost}] }` → DRAFT purchase order |

### Supplier invoices (`/api/v1/supplier-invoices`)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/?status=&supplierId=` | purchases.read | Paginated |
| GET | `/:id` | purchases.read | |
| GET | `/by-purchase/:id` | purchases.read | The invoice for a goods receipt, or `null` |
| POST | `/` | purchases.create | `{ purchaseId, invoiceNumber, invoiceDate, dueDate?, billedAmount, notes? }` → MATCHED or VARIANCE. One per receipt; the invoice number must be unique per supplier |
| POST | `/:id/approve` | purchases.approve | VARIANCE → APPROVED. Moves the receipt's amount due and the supplier balance by the difference |

### Customer groups and statements

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/v1/customer-groups?includeArchived=` | customers.read | With customer counts |
| POST | `/api/v1/customer-groups` | customers.update | `{ name, description? }`; name unique per business |
| PATCH | `/api/v1/customer-groups/:id` | customers.update | `{ name?, description?, status? }` |
| GET | `/api/v1/customers/:id/statement?from=&to=` | customers.read + debts.read | `YYYY-MM-DD`, business time zone; default: this month |
| GET | `/api/v1/suppliers/:id/statement?from=&to=` | purchases.read | Same shape |

A statement has `openingBalance`, `lines[{date, type, reference, description,
debit, credit, balance}]`, `totalDebit`, `totalCredit` and `closingBalance`.
Debit raises what is owed.

Other changes:
- Customers take `groupId` on create and update, and `?groupId=` on the list.

## Business setup: plans

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/v1/subscriptions/plans` | signed in (no business needed) | Active plans with limits, features and `selfService`: free plans, or paid plans with a trial. |
| POST | `/api/v1/businesses` | signed in | Optional `planCode`. Self-service plans start on that plan (a trial where it has one); a paid plan without a trial is refused with 403, an unknown one with 404. Without it, the default plan as before. |

---

## Overview (dashboard, module headlines, alerts)

Read-only figures for the redesigned dashboard, the headline cards on module
pages and the bell in the top bar. Branch and warehouse limits apply to every
figure. Periods are the last `days` local days (today included) against the
equal stretch before.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/v1/overview/dashboard?days=7\|30\|90` | reports.read | KPIs with daily series, daily sales and profit, sales by category, low stock, top sellers, recent activity. Members with branch limits get gross profit in place of net profit (expenses are whole-business). |
| GET | `/api/v1/overview/kpis/:module?days=` | per module | `products`, `inventory` (inventory.read), `sales` (sales.read), `customers` (customers.read), `employees` (employees.read), `purchases` (purchases.read, whole business), `finance` (accounting.read, whole business; posts waiting documents first, like the accounting reports). |
| GET | `/api/v1/overview/alerts` | any member | Counts of low stock, overdue debts, open findings and uncertain mobile payments — each only for members who may open its page. |

Also: `GET /api/v1/products` rows now carry `imageUrl` and `stockOnHand`
(warehouses in scope; null when stock is not tracked), and POS catalogue items
carry `categoryId`, `categoryName` and `imageUrl` for the till's product grid.

---

## Daljir One Phase 9 — AI and intelligence

See ADR-0013. All figures are computed in code; the assistant only reads,
and proposes actions that a person must confirm.

### Intelligence (`/api/v1/intelligence`)
| Method | Path | Permission |
|---|---|---|
| GET | `/insights?days=7\|14\|30\|90` | reports.read (branch scope applies) |
| GET | `/forecast?horizon&search&warehouseId&page&pageSize` | inventory.read |
| GET | `/reorder?warehouseId&leadTimeDays&coverDays` | inventory.read (warehouse scope applies) |
| POST | `/reorder/purchase-orders` | purchases.create (idempotent) — creates a DRAFT order |
| GET | `/findings?status&kind&page&pageSize` | reports.read |
| PATCH | `/findings/:id` `{status: DISMISSED\|RESOLVED, note?}` | reports.read (audited) |
| POST | `/findings/scan` | reports.read |

### Assistant (`/api/v1/assistant`, permission `ai.use`)
| Method | Path | Notes |
|---|---|---|
| GET | `/status` | `{engine: "claude"\|"rules"}` |
| GET | `/conversations` | the caller's own conversations |
| GET | `/conversations/:id` | with messages and proposals |
| DELETE | `/conversations/:id` | |
| POST | `/conversations` | `{content, locale}` — starts a conversation |
| POST | `/conversations/:id/messages` | `{content, locale}`; 429 `AI_LIMIT_REACHED` over the daily limit |
| POST | `/proposals/:id/confirm` | idempotent; re-checks permissions; claims once |
| POST | `/proposals/:id/reject` | |

Assistant tools: `sales_summary`, `sales_trends`, `top_products`,
`reorder_advice`, `demand_forecast`, `open_findings`, `receivables_summary`
(whole-business users only), `propose_purchase_order` (prepares a proposal
only). A tool is offered only if the user holds its permission.

---

## Daljir One Phase 8 — Integrations

See ADR-0012. Management routes need `integrations.manage`.

### Providers, webhooks and keys (`/api/v1/integrations`)

| Method | Path | Notes |
|---|---|---|
| GET | `/overview` | Last 7 days: payment requests by status, webhook deliveries, API requests |
| GET/POST | `/accounts` | `{ provider: WAAFIPAY \| SANDBOX_PAYMENTS \| WHATSAPP_CLOUD \| SMS_HTTP, name?, config, secrets }`. Secrets are never returned (`secretsSet` lists their names) |
| PATCH/DELETE | `/accounts/:id` | `{ name?, status?, config?, secrets? }`; unsent secrets are kept |
| POST | `/accounts/:id/test` | Messaging sends a test message `{ to }`; payments check the settings |
| GET/POST | `/webhooks` | `{ url, description?, events[] }`. The signing secret is returned once |
| PATCH/DELETE | `/webhooks/:id` | `{ url?, description?, events?, status? }` |
| POST | `/webhooks/:id/rotate-secret` | New secret, returned once |
| POST | `/webhooks/:id/test` | Queues a `webhook.test` event |
| GET | `/deliveries?endpointId=&status=` | Every attempt: status, HTTP code, duration, error, next try |
| POST | `/deliveries/:id/redeliver` | Sends a failed or dead delivery again |
| GET/POST | `/api-keys` | `{ name, scopes[], expiresInDays? }`. The key is returned once; scopes cannot exceed the creator's |
| POST | `/api-keys/:id/revoke` | |
| GET/POST | `/hooks/whatsapp/:token` | WhatsApp verification and signed delivery receipts (no session) |

### Mobile payment requests (`/api/v1/payment-requests`)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/?status=&debtId=` | debts.read | Paginated |
| GET | `/:id` | debts.read | |
| POST | `/` | debts.collect | Idempotent. `{ debtId, method: EVC_PLUS \| ZAAD \| SAHAL \| MOBILE_MONEY, payerPhone, amount?, accountId? }`. One open request per debt |
| POST | `/:id/cancel` | debts.collect | PENDING only |
| POST | `/:id/resolve` | debts.collect | UNKNOWN only. `{ outcome: "SUCCEEDED", providerTransactionId }` or `{ outcome: "FAILED", reason }` |

Statuses: PENDING → PROCESSING → SUCCEEDED, FAILED or UNKNOWN; CANCELLED.

### Webhook payload

```
POST <your url>
Daljir-Event: payment.received
Daljir-Delivery: <delivery id>
Daljir-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>

{ "id": "<event id>", "type": "payment.received", "createdAt": "…", "businessId": "…", "data": { … } }
```

Answer 2xx within 10 seconds. Anything else is retried with backoff (8
attempts), after which the delivery is DEAD.

### External API (`/api/ext/v1`)

`Authorization: Bearer dj_<prefix>_<secret>`. Rate limited per key. Lists
take `page`, `pageSize` (≤ 200) and `search`, and return `meta.total`.

| Method | Path | Scope |
|---|---|---|
| GET | `/me` | any |
| GET | `/products` | inventory.read |
| GET | `/stock?warehouseId=&productId=` | inventory.read |
| GET / POST | `/customers` | customers.read / customers.create (idempotent) |
| GET | `/sales?from=&to=&customerId=`, `/sales/:id` | sales.read |
| GET | `/debts?customerId=&open=` | debts.read |
| POST | `/payment-requests` | debts.collect (idempotent) |
| GET | `/payment-requests/:id` | debts.read |

### POS

- `POST /api/v1/pos/heartbeat` `{ terminalId, queued }` (sales.create): a till reports when it synced and how many offline sales it holds.
- Terminals return `lastSyncAt` and `lastSyncQueued`.

## Daljir One Phase 7 — Employees and Reporting

See ADR-0011.

### Employees (`/api/v1/employees`)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/` | employees.read or users.manage | Every member with profile, role, status, workplaces and last sign-in |
| GET | `/:id` | employees.read or users.manage | |
| PATCH | `/:id` | users.manage | `{ jobTitle?, department?, phone?, hireDate? (YYYY-MM-DD), employmentStatus?, roleId?, notes? }`. SUSPENDED and TERMINATED disable access; not for the owner or oneself |
| PUT | `/:id/assignments` | users.manage | `{ branchIds[], warehouseIds[] }` replaces them; empty means everywhere. 409 for owners and admins |
| GET | `/:id/activity?page=&pageSize=&action=&entityType=&from=&to=` | employees.read or users.manage | That person's entries in the activity log |

### Activity log (`/api/v1/activity`)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/?userId=&action=&entityType=&from=&to=&page=&pageSize=` | audit.read | `action` matches a prefix (`employee.`). Days in the business time zone. Not for branch-scoped members |
| GET | `/filters` | audit.read | `{ actions[], entityTypes[] }` seen in this business |

### Reports

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/api/v1/reports/branches?startDate=&endDate=` | reports.read | Per branch: transactions, sales, returns, net sales, average basket, revenue, gross profit, margin, expenses, profit after expenses. Totals equal the sales, profit and expenses reports |
| GET | `/api/v1/reports/employees?startDate=&endDate=` | reports.read | Per cashier: transactions, sales, discounts, returns, net sales, average basket, gross profit, voided sales |
| POST | `/api/v1/reports/exports` | reports.export | `{ report, rowCount, filters? }`. Records `report.export` in the activity log |

### Branch scope

An employee with branch or warehouse assignments is limited to them:
- Sales, POS sessions, branch expenses, goods receipts, stock adjustments and
  transfers out of a warehouse give `403 OUT_OF_SCOPE` elsewhere.
- Sales, dashboard, profit and inventory reports cover only their branches
  and warehouses.
- Receivables, payables, purchases, expenses, `/accounting/*` and
  `/activity` give `403 BRANCH_SCOPED`.

## Daljir One Phase 6 — Finance and Accounting

See ADR-0010. Mounted at `/api/v1/accounting`. Reads need `accounting.read`,
writes `accounting.manage`. Money is returned as strings with two decimals.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/accounts` | accounting.read | Chart with balances on each account's normal side |
| POST | `/accounts` | accounting.manage | `{ code, name, type, parentId?, description? }` |
| PATCH | `/accounts/:id` | accounting.manage | `{ code?, name?, description?, status? }`. System accounts keep their code and cannot be archived; archiving needs a zero balance |
| GET | `/accounts/:id/ledger?from=&to=` | accounting.read | General ledger with opening, running and closing balance |
| GET | `/payment-accounts` | accounting.read | With balances |
| POST | `/payment-accounts` | accounting.manage | `{ name, type, accountId?, methods[] }`. No `accountId` creates an asset account |
| PATCH | `/payment-accounts/:id` | accounting.manage | `{ name?, methods?, status? }` |
| GET | `/periods` | accounting.read | Newest first |
| POST | `/periods/:id/close` | accounting.manage | Posts pending documents first; 409 on drafts, failures or an earlier open month |
| POST | `/periods/:id/reopen` | settings.manage | Latest closed month only |
| GET | `/journals?status=&source=&accountId=&search=&from=&to=` | accounting.read | Paginated, with lines |
| GET | `/journals/:id` | accounting.read | |
| POST | `/journals` | accounting.manage | Idempotent. `{ entryDate, memo?, lines[{accountId, debit, credit, description?}] }` → DRAFT; must balance |
| PUT | `/journals/:id` | accounting.manage | Drafts only (409 otherwise) |
| DELETE | `/journals/:id` | accounting.manage | Drafts only |
| POST | `/journals/:id/post` | accounting.manage | Idempotent. Numbers it `JE-000001`; 409 in a closed month |
| POST | `/journals/:id/reverse` | accounting.manage | Idempotent. `{ entryDate?, memo? }`. Once per entry; not for expense or drawer entries, which follow their document |
| POST | `/sync` | accounting.read | Posts pending documents → `{ posted, reversed, failed[] }` |
| GET | `/health` | accounting.read | Ledger against receivables, payables and inventory |
| GET | `/reports/trial-balance?asOf=` | accounting.read | |
| GET | `/reports/profit-and-loss?from=&to=` | accounting.read | |
| GET | `/reports/balance-sheet?asOf=` | accounting.read | `balanced` is true when assets equal liabilities, equity and earnings to date |
| GET | `/reports/cash-flow?from=&to=` | accounting.read | Cash, bank and mobile money, grouped by source |

Dates are `YYYY-MM-DD`, calendar days in the business's time zone; the
default range is this month. Reports post pending documents first unless
`?sync=false`.

Other changes:
- Expense categories take `accountId` (an active EXPENSE account) on create
  and update.
- The worker runs `ledger-posting` every 3 minutes.

## Phase 4 — Customers, Credit & Debts

Source verified: `apps/api/src/modules/customers/*` on
`cursor/api-customers-95e7`. Mounted as `/customers` and `/debts`.

### Customers

| Method | Path | Permission |
|---|---|---|
| GET | `/customers` | `customers.read` |
| POST | `/customers` | `customers.create` |
| GET | `/customers/:id` | `customers.read` |
| PATCH | `/customers/:id` | `customers.update` |
| DELETE | `/customers/:id` | `customers.update` |
| PATCH | `/customers/:id/credit-limit` | `customers.update` |
| GET | `/customers/:id/credit` | `customers.read` |
| GET | `/customers/:id/addresses` | `customers.read` |
| POST | `/customers/:id/addresses` | `customers.update` |
| PATCH | `/customers/:id/addresses/:addressId` | `customers.update` |
| DELETE | `/customers/:id/addresses/:addressId` | `customers.update` |
| GET | `/customers/:id/notes` | `customers.read` |
| POST | `/customers/:id/notes` | `customers.update` |
| GET | `/customers/:id/sales` | `customers.read` |
| GET | `/customers/:id/debts` | `debts.read` |
| GET | `/customers/:id/payments` | `debts.read` |

> **RBAC gap**: `DELETE /customers/:id` (soft-disable) requires
> `customers.update` — there is no `customers.delete`. See
> `docs/05-RBAC/rbac-matrix.md`.

- `GET /customers` query: `page`, `pageSize`, `search` (matches
  `fullName`/`phone`/`email`), `type` (`INDIVIDUAL`/`BUSINESS`), `status`,
  `sortBy` (`fullName`, `createdAt`, `currentBalance`, `creditLimit`;
  default `createdAt`), `sortOrder`.
- `POST /customers` body: `createCustomerSchema` —
  `{ type?: "INDIVIDUAL"|"BUSINESS" (default INDIVIDUAL), fullName (2-160), phone?, email?, address?, creditLimit?: money (default 0), notes? }`.
  `phone` unique per business — duplicate is **409**.
- `PATCH /customers/:id` body: `updateCustomerSchema` — same fields
  optional, plus `status?: "ACTIVE"|"ARCHIVED"`.
- `DELETE /customers/:id` is a **soft-disable** (`status = ARCHIVED`), not
  a hard delete. Rejected **409** if the customer has any non-`PAID`/
  non-`CANCELLED` `CustomerDebt`, or `currentBalance > 0`, or **any**
  historical `Invoice` at all (even fully paid ones) — a customer with
  purchase history can never be hard- or soft-deleted into an
  unreferenceable state; disabling only requires zero outstanding balance
  and zero invoice history combined, which in practice means this only
  succeeds for a customer that was created but never transacted with.
- `PATCH /customers/:id/credit-limit` body: `{ creditLimit: money }`
  (picked/required from `updateCustomerSchema`). Writes an audit metadata
  diff (`previousLimit`, `newLimit`).
- `GET /customers/:id/credit` response:
  `{ customerId, creditLimit, currentBalance, availableCredit }` (all
  strings) — runs `checkCreditEligibility` with `amount: "0"` purely to
  reuse its balance-computation logic, not to check eligibility for a real
  amount.
- Addresses: `createCustomerAddressSchema` /
  partial-of-same for update — `{ label?, line1 (1-240), line2?, city?, region?, country?, isDefault?: boolean (default false) }`.
  Setting `isDefault: true` on create/update unsets `isDefault` on every
  other address for that customer in the same transaction (at most one
  default address at a time).
- Notes: `createCustomerNoteSchema` — `{ note: string (1-2000) }`, authored
  by the current user (`authorId`). No update/delete route exists for
  notes — they are append-only.
- `GET /customers/:id/sales` — paginated `Sale[]` for this customer.
- `GET /customers/:id/debts` query: `status` (`PENDING` /
  `PARTIALLY_PAID` / `PAID` / `CANCELLED` filter the stored settlement
  column; `OVERDUE` / `DUE_TODAY` are aliases for the live calendar
  predicates; `DUE_SOON` is **422**). Unpaginated, ordered by `dueDate`
  asc. See Debts below and
  [transactional-invariants.md](./transactional-invariants.md).
- `GET /customers/:id/payments` — all `DebtPayment[]` for this customer's
  debts, unpaginated, ordered by `paidAt` desc.
- Errors: 401, 403, 404 (customer/address not found), 409 (duplicate
  phone, disable blocked by outstanding balance/debt/invoice history).

### Debts

| Method | Path | Permission |
|---|---|---|
| GET | `/debts/overdue` | `debts.read` |
| GET | `/debts/due-today` | `debts.read` |
| GET | `/debts/aging` | `debts.read` |
| GET | `/debts` | `debts.read` |
| GET | `/debts/:id` | `debts.read` |
| POST | `/debts/:id/payments` | `debts.collect` |
| POST | `/debts/:id/remind` | `debts.remind` |

- `GET /debts` query: `page`, `pageSize`, `customerId`, `status`,
  `overdueOnly` (`"true"` → live overdue predicate, composed with `AND`
  so it cannot overwrite a `status=` clause), `dueDateFrom`/`dueDateTo`.
  Settlement statuses (`PENDING` / `PARTIALLY_PAID` / `PAID` /
  `CANCELLED`) filter the stored column. `status=OVERDUE` and
  `status=DUE_TODAY` are **aliases** for the calendar predicates
  (`dueDate` + `Business.timezone` + positive outstanding balance).
  `status=DUE_SOON` is **422** — there is no canonical due-soon window.
  `DebtStatus.OVERDUE` / `DUE_SOON` / `DUE_TODAY` are retained in the
  schema but are never written and must not be read as a source of truth.
- `GET /debts/overdue` — unpaginated list of the live overdue set
  (`overdueDebtWhere`), not `status = OVERDUE`.
- `GET /debts/due-today` — unpaginated list of debts due on the
  business's own calendar day (`Business.timezone`), excluding
  `PAID`/`CANCELLED` and requiring a positive outstanding balance.
- `GET /debts/aging` query: `customerId?`, `asOf?` (defaults to now).
  Response: `{ asOf, buckets: { current, "1-30", "31-60", "61-90", "90+": { count, total } }, totalOutstanding }`
  — ages from `CustomerDebt.dueDate` (i.e. receivables age from the
  invoice due date, unlike payables — see Purchases section below).
- `GET /debts/:id` response: serialized debt + `payments[]` + `invoice` +
  `customer: { id, fullName, phone, email }`.
- `POST /debts/:id/payments` body: `createDebtPaymentSchema` —
  `{ amount: positive money, method, reference?, notes?, paidAt?: date }`.
  Same reconciliation mechanism as `POST /sales/:id/payment` — see
  transactional-invariants doc §5.4. Rejected **409** if the debt is
  already `PAID`/`CANCELLED`, or overpaying. Response (201):
  `{ payment, debt, invoice, customerCurrentBalance }`.
- `POST /debts/:id/remind` body: `remindDebtSchema` —
  `{ channel?: "WHATSAPP"|"SMS"|"EMAIL"|"IN_APP", message?: string (max 1000) }`.
  Without `channel`, the first of WhatsApp, SMS, email that has both a
  configured provider and an address for the customer is used, else IN_APP.
  Rejected **409** if `outstandingAmount <= 0` or the customer has no phone
  or email for the chosen channel; **502** if the provider fails (nothing is
  counted as sent). **Idempotent per calendar
  day**: if a `Notification` with the same computed `title` already exists
  for this customer created today, the existing one is returned unchanged
  (`duplicated: true`, HTTP 200) rather than sending a second reminder;
  otherwise sends through the same `dispatchNotification` pipeline as
  automation and increments
  `CustomerDebt.remindersSent`/`lastReminderAt`. Response:
  `{ debtId, notificationId, duplicated, channel, delivered }` (`delivered`
  is `false` when no provider is configured and the reminder was only
  recorded), status 201 (new) or 200
  (duplicate).
- Errors: 401, 403, 404 (debt not found), 409 (already settled, overpayment,
  no outstanding balance to remind about).

---

## Phase 6 — Purchases, Payables & Expenses

Source verified: `apps/api/src/modules/purchases/*` and
`apps/api/src/modules/expenses/*` on `cursor/api-purchases-95e7`. Mounted
as `/suppliers`, `/purchase-orders`, `/purchases`, `/payables`,
`/expense-categories`, `/expenses`.

### Suppliers

| Method | Path | Permission |
|---|---|---|
| GET | `/suppliers` | `purchases.read` |
| POST | `/suppliers` | `purchases.create` |
| GET | `/suppliers/:id` | `purchases.read` |
| PATCH | `/suppliers/:id` | `purchases.create` |
| DELETE | `/suppliers/:id` | `purchases.create` |
| GET | `/suppliers/:id/purchases` | `purchases.read` |
| GET | `/suppliers/:id/payments` | `purchases.read` |
| POST | `/suppliers/:id/payments` | `purchases.create` |

> **RBAC gap**: every supplier mutation (create/update/disable/payments)
> reuses `purchases.create` — there is no `suppliers.*` family. See
> `docs/05-RBAC/rbac-matrix.md`.

- `POST /suppliers` body: `createSupplierSchema` —
  `{ name (2-160), phone?, email?, address?, contactPerson?, notes? }`.
  No uniqueness constraint observed on `phone`/`email` for suppliers
  (unlike Customers, where `phone` is unique).
- `PATCH /suppliers/:id` body: `updateSupplierSchema` — same fields
  optional, plus `status?: "ACTIVE"|"ARCHIVED"`.
- `DELETE /suppliers/:id` is a **soft-disable** (`status = ARCHIVED`).
  Rejected **409** if `currentBalance > 0`, or if the supplier has **any**
  `Purchase` or `PurchaseOrder` history at all.
- `POST /suppliers/:id/payments` body: `createSupplierPaymentSchema` —
  `{ purchaseId?: string, amount: positive money, method, reference?, notes?, paidAt?: date }`.
  Two modes:
  - **Targeted** (`purchaseId` provided): applies the full `amount` to that
    one purchase; rejected **409** if it exceeds that purchase's
    `amountDue`, or **404** if the purchase doesn't belong to this
    business+supplier.
  - **FIFO on account** (`purchaseId` omitted): applies `amount` across
    the supplier's outstanding purchases ordered by `receivedAt` ascending
    (oldest first), splitting across purchases as needed; rejected **409**
    if `amount` exceeds the supplier's total outstanding balance. The
    `SupplierPayment` row itself is recorded with `purchaseId: null` in
    this mode.
  - Either way, `Supplier.currentBalance` is recalculated from the
    authoritative `Purchase.amountDue` sum afterward (see invariants doc
    §11). Response (201): `{ payment, supplierCurrentBalance }`.
- Errors: 401, 403, 404 (supplier/purchase not found), 409 (outstanding
  balance/purchase history blocks disable, overpayment).

### Purchase Orders

| Method | Path | Permission |
|---|---|---|
| GET | `/purchase-orders` | `purchases.read` |
| POST | `/purchase-orders` | `purchases.create` |
| GET | `/purchase-orders/:id` | `purchases.read` |
| POST | `/purchase-orders/:id/approve` | `purchases.create` |
| POST | `/purchase-orders/:id/cancel` | `purchases.create` |

> **RBAC gap**: no `purchase_orders.*` family — all mutations reuse
> `purchases.create`.

- `POST /purchase-orders` body: `createPurchaseOrderSchema` —
  `{ supplierId, warehouseId, expectedAt?: date, notes?, items: [{ productId, variantId?, quantity: positive, unitCost: positive money }] (min 1) }`.
  Creates a `PurchaseOrder` (`status: DRAFT`) with computed
  `subtotal`/`taxAmount (always 0)`/`totalAmount` and `PurchaseOrderItem`
  rows. **This is a non-inventory commitment**: it never calls
  `applyStockMovement`; stock only moves when the order is later received
  via `POST /purchases`.
- `POST /purchase-orders/:id/approve`: `DRAFT → SENT`. Rejected **409**
  from any other status.
- `POST /purchase-orders/:id/cancel`: rejected **409** if status is
  `RECEIVED`, `PARTIALLY_RECEIVED`, or already `CANCELLED`. Otherwise
  → `CANCELLED` from any state (including `DRAFT`, `SENT`).
- Errors: 401, 403, 404 (order/supplier/warehouse/product/variant not
  found), 409 (invalid status transition).

### Purchases (Goods Receipt)

| Method | Path | Permission |
|---|---|---|
| GET | `/purchases/returns` | `purchases.read` |
| GET | `/purchases/returns/:returnId` | `purchases.read` |
| GET | `/purchases` | `purchases.read` |
| POST | `/purchases` | `purchases.create` |
| GET | `/purchases/:id` | `purchases.read` |
| POST | `/purchases/:id/returns` | `purchases.create` |

> There is no separate `GoodsReceipt` model — `Purchase` **is** the
> goods-receipt document and the stock-incrementing transaction. See the
> Roadmap doc's scope notes.

- `GET /purchases` query: `page`, `pageSize`, `supplierId`, `warehouseId`,
  `status`, `dateFrom`/`dateTo` (on `receivedAt`).
- `POST /purchases` body: `createPurchaseSchema` —
  `{ purchaseOrderId?, supplierId, warehouseId, notes?, items: [{ productId, variantId?, quantity: positive, unitCost: positive money }] (min 1) }`.
  If `purchaseOrderId` is provided, it must belong to the same
  supplier and be `SENT` or `PARTIALLY_RECEIVED` (409 otherwise). Full
  transactional mechanism (numbering, stock movement, weighted-average
  cost update, purchase-order status advancement) documented in
  transactional-invariants doc §10. `taxAmount` is **always `0`** — the
  validation schema has no tax field for purchases (see Roadmap doc).
  Response (201): purchase + `items[]`.
- `GET /purchases/:id` response: purchase + `items[]`.
- `POST /purchases/:id/returns` body: `createPurchaseReturnSchema` —
  `{ reason?: string (max 500), items: [{ purchaseItemId, quantity: positive }] (min 1) }`.
  Each `purchaseItemId` must belong to this purchase. Return quantity
  (this + all prior non-cancelled returns against that line) rejected
  **409** if it exceeds the originally received quantity. Runs
  `assertSufficientStock` then `applyStockMovement` (`RETURN_OUT`,
  negative) — rejected **409** if the stock has already been resold and
  isn't available to return. Reduces the purchase's
  `totalAmount`/`amountDue` (floored at 0) and recalculates
  `Supplier.currentBalance`. Response (201): return + `items[]`.
- `GET /purchases/returns`, `GET /purchases/returns/:returnId` — list/get
  purchase returns (`supplierId`/`purchaseId` filters on the list).
- Errors: 401, 403, 404 (purchase/order/supplier/warehouse/product/
  variant/return not found), 409 (invalid PO status, insufficient stock on
  return, over-return quantity).

### Payables

| Method | Path | Permission |
|---|---|---|
| GET | `/payables/outstanding` | `purchases.read` |
| GET | `/payables/aging` | `purchases.read` |
| GET | `/payables/payments` | `purchases.read` |

- `GET /payables/outstanding` query: `page`, `pageSize`. Response:
  suppliers with `currentBalance > 0`, plus `meta.totalOutstanding`
  (business-wide sum, not just the current page).
- `GET /payables/aging` query: `supplierId?`, `asOf?` (defaults to now).
  **Ages from `Purchase.receivedAt`** (the goods-receipt date), **not**
  from a due date — `Purchase` has no due-date field. This is the
  opposite of customer-debt aging, which ages from `CustomerDebt.dueDate`.
  Same bucket shape as `/debts/aging`.
- `GET /payables/payments` query: `page`, `pageSize`, `supplierId?`,
  `purchaseId?`, `dateFrom`/`dateTo` (on `paidAt`) — history of
  `SupplierPayment` rows.
- Errors: 401, 403.

### Expense Categories

| Method | Path | Permission |
|---|---|---|
| GET | `/expense-categories` | `expenses.read` |
| POST | `/expense-categories` | `expenses.create` |
| GET | `/expense-categories/:id` | `expenses.read` |
| PATCH | `/expense-categories/:id` | `expenses.create` |
| DELETE | `/expense-categories/:id` | `expenses.create` |

> **RBAC gap**: update/delete reuse `expenses.create` — there is no
> `expenses.update`/`expenses.delete`.

- `POST` body: `createExpenseCategorySchema` — `{ name (1-120), description? }`.
- `PATCH` body: `updateExpenseCategorySchema` — both optional.
- Errors: 401, 403, 404 (category not found).

### Expenses

| Method | Path | Permission |
|---|---|---|
| GET | `/expenses/summary/by-category` | `expenses.read` |
| GET | `/expenses` | `expenses.read` |
| POST | `/expenses` | `expenses.create` |
| GET | `/expenses/:id` | `expenses.read` |
| PATCH | `/expenses/:id` | `expenses.create` |
| DELETE | `/expenses/:id` | `expenses.create` |

- `GET /expenses` query: `page`, `pageSize`, `categoryId`, `branchId`,
  `method`, `dateFrom`/`dateTo` (on `expenseDate`).
- `POST` body: `createExpenseSchema` —
  `{ categoryId, branchId?, amount: positive money, description (1-500), method?, reference?, expenseDate?: date (defaults to now) }`.
  `categoryId` and, if provided, `branchId` are re-resolved against the
  tenant.
- `PATCH` body: `updateExpenseSchema` — same fields optional.
- `DELETE /expenses/:id` is a **hard delete** (unlike every other
  "delete" endpoint in this audit, which soft-disables/archives) — there
  is no state that blocks it.
- `GET /expenses/summary/by-category` query: `branchId?`,
  `dateFrom`/`dateTo`. Response: `{ categories: [{ categoryId, categoryName, count, totalAmount }], totalAmount }`.
- Errors: 401, 403, 404 (expense/category/branch not found).

---

## Phase 5 — Automation & Notifications

Source verified: `apps/api/src/modules/automation/*` and
`apps/api/src/modules/notifications/*` on
`cursor/automation-worker-95e7`. Mounted as `/automation` and
`/notifications`.

> **RBAC gap**: every route in both modules requires the single
> `automation.manage` key — there is no channel- or resource-scoped
> breakdown (e.g. no separate key for "read executions" vs. "edit rules").

### Automation Rules & Executions

| Method | Path | Permission |
|---|---|---|
| GET | `/automation/rules` | `automation.manage` |
| POST | `/automation/rules` | `automation.manage` |
| GET | `/automation/rules/:id` | `automation.manage` |
| PATCH | `/automation/rules/:id` | `automation.manage` |
| DELETE | `/automation/rules/:id` | `automation.manage` |
| POST | `/automation/rules/:id/activate` | `automation.manage` |
| POST | `/automation/rules/:id/deactivate` | `automation.manage` |
| POST | `/automation/rules/:id/test` | `automation.manage` |
| GET | `/automation/executions` | `automation.manage` |
| GET | `/automation/executions/:id` | `automation.manage` |

- `GET /automation/rules` query: `page`, `pageSize`, `isActive`
  (`"true"`/`"false"`), `search` (matches `name`).
- `POST` body: `createAutomationRuleSchema` —
  `{ name (2-160), description?, isActive?: boolean (default true), triggers: [{ type: "INVOICE_DUE_SOON"|"INVOICE_DUE_TODAY"|"INVOICE_OVERDUE"|"LOW_STOCK"|"MANUAL", offsetDays?: int, config?: object }] (min 1), actions: [{ type: "SEND_WHATSAPP"|"SEND_SMS"|"SEND_EMAIL"|"CREATE_NOTIFICATION"|"WEBHOOK", order?: int ≥ 0 (default 0), templateId?, config?: object }] (min 1) }`.
  `name` unique per business — duplicate **409**. Any `templateId`
  referenced by an action must belong to this tenant (404 otherwise).
- `PATCH` body: `updateAutomationRuleSchema` — `triggers`/`actions`, when
  provided, **fully replace** the existing set (delete-all then
  create-many inside the same transaction) rather than merging/patching
  individual triggers or actions.
- `DELETE` — hard delete. Response: `{ id }`.
- `POST .../activate` / `.../deactivate` — toggle `isActive`, no state
  restrictions.
- `POST .../test` body: `testAutomationRuleSchema` — `{ debtId?: string }`.
  **Dry run only** — evaluates real trigger matches against real debt data
  (optionally scoped to one `debtId`, 404 if it doesn't resolve) but never
  dispatches a notification or writes an execution row. Response:
  `{ ruleId, ruleName, isActive, triggers: [{ triggerId, type, offsetDays, matchedCount, matchedDebts: [...] }], wouldFireActions, note }`.
- `GET /automation/executions` query: `page`, `pageSize`, `ruleId`,
  `status` (`PENDING`/`RUNNING`/`SUCCESS`/`FAILED`/`SKIPPED`),
  `dateFrom`/`dateTo`. Each item includes nested `rule: { id, name }`,
  `debt: { id, dueDate, outstandingAmount }`,
  `notifications: [{ id, channel, status }]`.
- `GET /automation/executions/:id` — full execution with `rule`,
  `trigger`, `debt`, `notifications` (each including its `logs`).
- Errors: 401, 403, 404 (rule/template/debt/execution not found), 409
  (duplicate rule name).

### Notification Templates, History & Test Send

| Method | Path | Permission |
|---|---|---|
| GET | `/notifications/templates` | `automation.manage` |
| POST | `/notifications/templates` | `automation.manage` |
| GET | `/notifications/templates/:id` | `automation.manage` |
| PATCH | `/notifications/templates/:id` | `automation.manage` |
| DELETE | `/notifications/templates/:id` | `automation.manage` |
| POST | `/notifications/templates/:id/preview` | `automation.manage` |
| GET | `/notifications` | `automation.manage` |
| GET | `/notifications/:id` | `automation.manage` |
| GET | `/notifications/:id/logs` | `automation.manage` |
| POST | `/notifications/send-test` | `automation.manage` |

- `POST /notifications/templates` body:
  `createNotificationTemplateSchema` —
  `{ key (1-80), channel: "WHATSAPP"|"SMS"|"EMAIL"|"IN_APP", subject?: string (max 160), body: string (1-4000), variables?: object (default {}), isActive?: boolean (default true) }`.
  `(businessId, key, channel)` unique — duplicate **409**.
- `PATCH` body: `updateNotificationTemplateSchema` — `subject`/`body`/
  `variables`/`isActive` optional. Updating `body` auto-increments
  `version`.
- `DELETE` — hard delete. Response: `{ id }`.
- `POST .../preview` body: `{ variables?: object }` (loose, not a named
  exported schema). Response: `{ subject, body }` with
  `{{variable}}` placeholders substituted — no notification/log rows are
  written; this is render-only.
- `GET /notifications` query: `page`, `pageSize`, `channel`, `status`
  (`PENDING`/`SENT`/`DELIVERED`/`FAILED`/`READ`), `customerId`,
  `dateFrom`/`dateTo`. Each item includes `customer: { id, fullName, phone }`
  and `template: { id, key }`.
- `GET /notifications/:id` — full notification with `logs[]` (ordered
  oldest-first) and every channel-message array
  (`whatsAppMessages`/`smsMessages`/`emailMessages`).
- `GET /notifications/:id/logs` — paginated `NotificationLog[]` for one
  notification.
- `POST /notifications/send-test` body:
  `{ templateId, to: string (min 3), variables?: object }` (a local
  `sendTestSchema`, not exported from `@daljir/validation`). Renders the
  template and calls the exact same `dispatchNotification` pipeline used
  by automation (see transactional-invariants doc §9) — full logging
  guarantee applies. Response (201): `{ notificationId, status, attempts, provider, providerMessageId }`.
- Errors: 401, 403, 404 (template/notification not found), 409 (duplicate
  template key+channel).

---

## Phase 7 — Reports & Analytics (19 endpoints)

Source verified: `apps/api/src/modules/reports/*` on
`cursor/api-reports-95e7`. Mounted as `/reports`. Every route shares the
same guard: `requireAuth, requireTenant, requirePermission("reports.read")`.
**All query-parameter validation failures in this module return 422**, not
400 — see Conventions above.

| Method | Path |
|---|---|
| GET | `/reports/dashboard` |
| GET | `/reports/sales` |
| GET | `/reports/sales/by-branch` |
| GET | `/reports/sales/by-customer` |
| GET | `/reports/sales/by-product` |
| GET | `/reports/sales/by-payment-method` |
| GET | `/reports/sales/top-products` |
| GET | `/reports/inventory/valuation` |
| GET | `/reports/inventory/movements` |
| GET | `/reports/inventory/low-stock` |
| GET | `/reports/inventory/expiring-batches` |
| GET | `/reports/inventory/slow-moving` |
| GET | `/reports/profit` |
| GET | `/reports/profit/by-product` |
| GET | `/reports/receivables/aging` |
| GET | `/reports/receivables/collections` |
| GET | `/reports/purchases` |
| GET | `/reports/expenses` |
| GET | `/reports/payables` |

- `GET /reports/dashboard` query: `asOf?` (defaults to now). Response:
  `{ asOf, today, thisWeek, thisMonth, outstandingReceivables, lowStockCount, overdueDebtCount }`
  where each of `today`/`thisWeek`/`thisMonth` is
  `{ revenue, transactionCount, grossProfit, cashCollected }` (money
  strings). Day, week (Monday) and month boundaries follow
  `Business.timezone`. `revenue` is money charged including tax, minus
  returns; `grossProfit` is defined under `GET /reports/profit`.
- `GET /reports/sales` query: `startDate?`, `endDate?`, `groupBy?`
  (`day`/`week`/`month`, default `day`), `branchId?`, `customerId?`,
  `page`, `limit`. Response:
  `{ range, totals: { revenue, returns, netRevenue, discount, tax, transactionCount, averageBasketValue }, breakdown: [{ period, revenue, discount, tax, transactionCount }] }`.
- `GET /reports/sales/by-branch|by-customer|by-product` query:
  `startDate?`, `endDate?`, `page`, `limit`. Grouped/paginated breakdown
  by that dimension, `meta` total = distinct-group count (not row count).
- `GET /reports/sales/by-payment-method` query: `startDate?`, `endDate?`
  (no pagination — small, fixed cardinality). Response includes
  `meta.totalAmount`.
- `GET /reports/sales/top-products` query: `startDate?`, `endDate?`,
  `sortBy?` (`quantity`/`revenue`, default `revenue`), `limit` (max 100,
  default 10, **no `page`** — this is a fixed top-N, not a paginated
  list).
- `GET /reports/inventory/valuation` query: `warehouseId?`, `page`,
  `limit`. Response: `{ totalValuation, totalQuantity, byWarehouse: [...] }`.
  (Uses raw SQL to join `StockLevel` with cost price — see
  `reports/lib/raw.ts`. This is a *separate* implementation from
  `GET /inventory/stock-levels/valuation` in the Inventory module; both
  compute a similar total but were not observed to share code — verify
  they agree before treating them as interchangeable.)
- `GET /reports/inventory/movements` query: `startDate?`, `endDate?`,
  `warehouseId?` (default range 30 days). Response:
  `{ range, byType: [{ type, quantity, movementCount }] }`.
- `GET /reports/inventory/low-stock` query: `warehouseId?`, `page`,
  `limit`. Each row includes `status: "OUT_OF_STOCK" | "LOW_STOCK"`.
- `GET /reports/inventory/expiring-batches` query: `warehouseId?`,
  `days?` (0-730, default 30), `page`, `limit`. Each row includes
  `isExpired: boolean`.
- `GET /reports/inventory/slow-moving` query: `warehouseId?`, `days?`
  (1-365, default 30), `page`, `limit`. "Slow moving" = positive
  `StockLevel.quantity` with **zero** `SALE_OUT` movements in the window
  — computed by loading up to 5000 stock-level rows and a
  `groupBy` of recent sale-out movements, then filtering in application
  code (not a single SQL query) — **flagged for scale concern**: the
  hard-coded `take: 5000` cap means a business with more than 5000
  distinct stock lines will silently see an incomplete slow-moving report
  with no error or warning.
- `GET /reports/profit` query: `startDate?`, `endDate?`, `groupBy?`
  (default `day`). Response: `{ range, totals: { revenue, cost, grossProfit, marginPercent }, breakdown: [...] }`.
  `revenue` excludes tax and is net of line discounts, the order-level
  discount and returns; `cost` is net of returned goods. A return counts on
  the day it happened. Buckets start at local midnight in
  `Business.timezone`, returned as UTC instants.
  `marginPercent` is `"0.00"` when revenue is zero (guarded, not a
  divide-by-zero).
- `GET /reports/profit/by-product` query: `startDate?`, `endDate?`,
  `page`, `limit`.
- `GET /reports/receivables/aging` query: `asOf?`, `page`, `limit`. Loads
  up to 20000 open debts (`MAX_OPEN_DEBTS`) before bucketing/pagination —
  same class of scale flag as slow-moving, at a higher cap. Response:
  `{ asOf, totalOutstanding, buckets: [...], byCustomer: [...] }`
  (paginated on `byCustomer` only; `buckets` is always complete).
- `GET /reports/receivables/collections` query: `startDate?`, `endDate?`
  (no pagination). Response: `{ range, totalCollected, paymentCount, byMethod: [...] }`
  — based on `DebtPayment`, not `Payment` (i.e. cash-sale payments that
  never touched a `CustomerDebt` are excluded from "collections").
- `GET /reports/purchases` query: `startDate?`, `endDate?`, `groupBy?`,
  `supplierId?`, `page`, `limit`. Response includes both a time-bucketed
  `breakdown` and a paginated `bySupplier` (with `meta` = distinct
  supplier count).
- `GET /reports/expenses` query: `startDate?`, `endDate?`, `categoryId?`,
  `page`, `limit`. Grouped by category.
- `GET /reports/payables` query: `supplierId?`, `page`, `limit`.
  Response: `{ totalPayable, suppliers: [{ supplierId, supplierName, supplierPhone, outstandingBalance }] }`.
- Errors: 401, 403, **422** (invalid/oversized/inverted date range,
  out-of-bounds `page`/`limit`/`days` — see Conventions above; note this
  is **422**, not 400, unlike every other module).

---

## Phase 8 — Super Admin

> **Not verified in this audit** — these routes belong to the shared
> foundation layer (present identically across all six branches) and are
> outside the six domains this document set out to verify. A quick read of
> `apps/api/src/modules/admin/admin.routes.ts` shows the actual mounted
> paths are `GET /admin/overview`, `GET /admin/businesses`,
> `GET /admin/users`, `GET /admin/system-health`, `GET /admin/audit-logs`
> (all behind `requirePlatformAdmin`, not a business permission key) —
> this **differs** from the `GET /admin/subscriptions` entry below, which
> does not appear to exist in the shipped router. Flagged as a discrepancy
> for a future audit of the admin module specifically; left unchanged here
> since Super Admin was not part of this task's scope.

GET /admin/businesses
GET /admin/users
GET /admin/subscriptions
GET /admin/system-health
GET /admin/audit-logs

---

## Data import (ADR-0014)

Bulk import of products (with optional opening stock), opening stock,
customers, suppliers and categories. A file is **checked first and saved
only when every row is correct**; the import is one transaction.

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/imports/entities` | signed in | `[{ entity, allowed, columns: [{ key, required, kind }] }]` |
| GET | `/imports` | signed in | History, only for entities the member may import. `page`, `limit` |
| GET | `/imports/:entity/template` | entity's permission | `format=xlsx\|csv`, `locale=en\|so`. Excel has a Data sheet with drop-downs from the business's own lists, and an Instructions sheet |
| POST | `/imports/:entity/preview` | entity's permission | Raw file body (`application/octet-stream`), `X-File-Name` URI-encoded. Max 5 MB, 5,000 rows. Saves nothing; returns **201** with the check |
| GET | `/imports/:id` | entity's permission | One check |
| POST | `/imports/:id/commit` | entity's permission | `idempotent`. Re-checks the rows; imports all or nothing |

Entity permissions: products and categories `inventory.create` (opening
quantity in a products file also needs `inventory.adjust`), openingStock
`inventory.adjust`, customers `customers.create`, suppliers `purchases.create`.

Check response (`ImportJob`): `id, entity, fileName, status
(VALIDATED|INVALID|IMPORTING|IMPORTED), totalRows, validRows, errorCount,
warningCount, errors[], warnings[], result, lastError, createdAt,
importedAt, expiresAt, preview[]` (first 50 rows as they will be saved).
At most 500 issues are returned per list; the counts are complete.

Issue: `{ row, column, code, params }`. `row` is the spreadsheet row
(heading = 1); `row: 0` is about the whole file. Error codes:
`emptyFile, tooManyRows, missingColumn, required, tooLong, notNumber,
belowMin, aboveMax, tooManyDecimals, invalidEmail, invalidPhone,
invalidChoice, duplicateInFile, exists, notFound, trackingNeedsAdjustment,
warehouseRequired, notTracked, noPermission, planLimit`. Warnings:
`unknownColumn`, `willCreate` (a category or brand that will be created).

Headings may be the column key, the English label or the Somali label.

Commit errors: **409** `IMPORT_HAS_ERRORS` (check has errors),
`IMPORT_EXPIRED` (older than 24 hours), `IMPORT_IN_PROGRESS`. If data
changed since the check, commit returns 200 with `status: INVALID` and the
new errors, and saves nothing.

Opening stock goes through the stock engine: one stock adjustment per
warehouse (reason `OTHER`, reference `IMPORT-…`), with an `ADJUSTMENT_IN`
movement per line. Batch, serial and variant products are refused
(`trackingNeedsAdjustment`) and must use a stock adjustment.

## Business zakat (ADR-0020)

- `GET /zakat/figures` (`accounting.read`) → `{ asOf, currency, doubtfulAfterDays, cash,
  inventoryCost, inventorySelling, receivablesGood, receivablesDoubtful, payables }`, read
  from the books after posting what is waiting.
- `POST /zakat/preview` (`accounting.read`) body `{ valuation (COST|SELLING), nisabBasis
  (GOLD|SILVER), metalPricePerGram, yearBasis (LUNAR|SOLAR) = LUNAR, includeDoubtful =
  false, otherAssets = 0, otherLiabilities = 0 }` → `{ figures, result: { inventory,
  receivables, assets, liabilities, zakatableAmount, nisabAmount, rate, reachesNisab,
  zakatDue } }`. Nothing is saved.
- `GET /zakat/calculations` (`accounting.read`) → the last 20 saved calculations.
- `POST /zakat/calculations` (`accounting.manage`, idempotent) body: the same choices plus
  `notes?` → **201**, a saved calculation with its figures, choices and result. Audited
  `zakat.calculated`.
- `POST /zakat/calculations/:id/paid` (`accounting.manage`) body `{ amount, paidAt? }`.
  Audited `zakat.paid`; **409** if it is already marked paid. Nothing is posted to the
  ledger.

## Smart debt book (ADR-0017)

`GET /customers/:id/trust` (`customers.read`) →
`{ customerId, grade (NEW|GOOD|FAIR|RISKY), score (0–100 | null), debts, onTime,
late, overdue, overdueAmount, outstanding, suggestedLimit | null, creditLimit,
reasons[] }`. A reason is `{code: NEW}`, `{code: ON_TIME, count}`,
`{code: LATE, count, averageDays}` or `{code: OVERDUE, count, amount, days}`.
`GET /customers` rows also carry `trust: {grade, score}`.

`GET /automation/debt-reminders` (`automation.manage`) →
`{ configured, enabled, channel (WHATSAPP|SMS|null), rules[{id, name, isActive}] }`.
`PUT /automation/debt-reminders` body `{ channel: WHATSAPP|SMS, enabled?: boolean }`
creates or updates the three preset rules (2 days before, due today, overdue) and
their `debt.due_soon`, `debt.due_today`, `debt.overdue` templates; it returns the same
shape. Audited as `automation.debt_reminders_setup`.

## Mobile money at the till (ADR-0018)

All need `sales.create` and an open cash drawer of the caller.

- `GET /pos/mobile-money` → `{ available, provider (WAAFIPAY|SANDBOX_PAYMENTS|null) }`
- `POST /pos/mobile-charges` (idempotent) body `{ sessionId, amount, method
  (EVC_PLUS|ZAAD|SAHAL|MOBILE_MONEY), payerPhone, customerId? }` → **201**
  `PaymentRequestSummary` with `purpose: "POS_SALE"`. The prompt is sent at once.
  Errors: **409** `MOBILE_MONEY_NOT_CONNECTED`, `MOBILE_CHARGE_IN_PROGRESS` (another
  prompt from this till is still waiting), `SESSION_CLOSED`.
- `GET /pos/mobile-charges/:id` → the request; the till polls until the status is no longer
  `PENDING` or `PROCESSING`.
- `POST /pos/mobile-charges/:id/cancel` → only while `PENDING` (not yet sent).

Checkout and offline sync: a tender may carry `paymentRequestId`. **409**
`MOBILE_CHARGE_NOT_PAID`, `MOBILE_CHARGE_USED`, `MOBILE_CHARGE_MISMATCH` (other business,
other till, method or amount differ). The payment's reference becomes the provider's
transaction id.

`PaymentRequestSummary` gained `purpose`, `saleId` and `saleNumber`. `debtId` and
`customerId` are now nullable. A `POS_SALE` request that is `SUCCEEDED` with no `saleId`
was paid but never became a sale.

## Second currency at the till (ADR-0019)

- `GET /currency` (any member) → `{ baseCurrency, secondCurrency | null, rate | null,
  roundingStep | null, rateSetAt, rateSetBy }`
- `PUT /currency` (`settings.manage` or `pos.manage`) body `{ secondCurrency
  (SOS|SLSH|USD|KES|ETB|DJF) | null, rate?, roundingStep? }`. A new rate adds a history
  row. `null` turns it off. 400 `SAME_CURRENCY` when it is the base currency.
- `GET /currency/rates?limit=` → recent rates `{ id, currency, rate, setBy, createdAt }`

Tenders (POS checkout, offline sync, sales-order fulfilment): a cash tender may carry
`currency` and `exchangeRate`, with `amount` in that currency. The payment's `amount` is the
base currency. It also carries `tenderCurrency`, `tenderAmount` and `exchangeRate`.

Errors: **409** `RATE_CHANGED` (details `{ rate }`), `CURRENCY_NOT_ACCEPTED`; **400** for
a currency on a tender other than cash.

`ReceiptSnapshot.second`: `{ currency, rate, totalAmount, change, amountDue }`.
`totalAmount` and `amountDue` are rounded up to the note; `change` is rounded to the
nearest note. Payments on the receipt may carry `tenderCurrency` and `tenderAmount`.

---

## Assistant on WhatsApp and morning brief (ADR-0016)

`POST /integrations/hooks/whatsapp/:token` (signed by Meta) now also takes `messages`.
- A text from a member's phone is answered by the assistant on WhatsApp.
- Other senders get no reply.
- The response gains `messages` (how many new messages were accepted).

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/assistant/morning-brief` | reports.read | `{ enabled, channel (WHATSAPP\|EMAIL), phone, email, whatsappReady, emailReady, preview }` |
| PUT | `/assistant/morning-brief` | reports.read | `{ enabled, channel }`; WhatsApp needs a phone on the account (400) |
| POST | `/assistant/morning-brief/send` | reports.read | Sends today's brief now; 3 an hour; 502 `BRIEF_NOT_SENT` if neither WhatsApp nor email works |
