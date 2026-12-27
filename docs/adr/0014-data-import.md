# ADR-0014: Data import — templates, check before saving, all-or-nothing import

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-31
- **Responsible reviewer:** to be assigned

## Context
New businesses arrive with their products, customers and suppliers in
spreadsheets. Before this change every record had to be typed into a form,
and only report CSV export existed. The owner asked for a template that each
business downloads and fills in, and a check that reports every missing or
wrong value **before** anything reaches the database.

The Blueprint does not describe bulk import, so this ADR records the design.

## Decision
1. **Two steps: check, then import.** `POST /imports/:entity/preview`
   reads the file and checks every row, but saves no records. It stores the
   parsed rows and the issues in `import_jobs`. `POST /imports/:id/commit`
   imports only a check with no errors.
2. **All or nothing.** The commit runs in one PostgreSQL transaction.
   Rows are checked again inside the commit, so data that changed since the
   preview (a SKU taken meanwhile) stops the import, and nothing is saved.
   The job is claimed `VALIDATED → IMPORTING` with a conditional update, and
   the route is `idempotent`, so a double click never imports twice.
3. **Stock goes through the stock engine.** Opening quantities become a stock
   adjustment with `ADJUSTMENT_IN` movements (rule 6). Batch, serial and
   variant products are refused, because a plain quantity cannot describe
   them.
4. **Templates come from the business's own data.** The Excel template has
   drop-down lists of the business's categories, brands, units and
   warehouses, and an Instructions sheet in English or Somali. CSV is offered
   too. Headings are matched by key, English label or Somali label.
5. **Permissions, scope and plan limits apply as in the forms.** Each entity
   needs the permission of its create form. Warehouses outside the member's
   scope are not found. The product plan limit is checked for the whole file
   (`assertWithinPlan` gained an `adding` count).
6. **Limits.** 5 MB, 5,000 rows, a check is valid for 24 hours, at most 500
   issues are returned per list. Values are typed on read (money 2 decimals,
   quantity 3), and CSV output guards against formula injection.
7. **Library.** `exceljs` reads and writes `.xlsx` on the API.

## Consequences
- Import is a new capability outside the Blueprint and needs approval.
- `import_jobs` keeps the parsed rows of each check (up to 5,000 rows), so a
  clean-up of old checks can be added later if the table grows.
- Products, customers, suppliers and categories created by import are the
  same records as those made by the forms, so reports and accounting need no
  change.
