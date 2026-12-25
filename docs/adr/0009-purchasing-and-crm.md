# ADR-0009: Purchasing and CRM — requests, three-way matching, groups, statements

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-26
- **Responsible reviewer:** to be assigned

## Context
Blueprint Phase 5 asks for suppliers, customers, purchase orders, goods
receipts, supplier invoices, and customer and supplier statements (sections
6.8 and 6.9 add purchase requests, customer groups and activity history).
The acceptance criterion is: *purchasing and sales workflows update the
appropriate business records.* Suppliers, customers, purchase orders and
goods receipts already existed. A goods receipt also carried the amount
owed, so nothing recorded the supplier's own bill.

## Decision
1. **Purchase requests.** DRAFT → SUBMITTED → APPROVED → CONVERTED, or
   REJECTED / CANCELLED. A new permission, `purchases.approve`, decides.
   Nobody approves their own request unless they hold `settings.manage`
   (the owner of a small shop). Converting writes a DRAFT purchase order
   through the same function as `POST /purchase-orders`.
2. **Supplier invoices are matched, not re-keyed.** One invoice per goods
   receipt. It records the supplier's number, date, due date and billed
   amount, and is compared with:
   - what was received, and
   - with an order, the received quantities at the ordered costs.
   If all three agree the invoice is MATCHED and nothing else changes. If
   not, it is VARIANCE. The amount owed moves only when someone with
   `purchases.approve` accepts the difference.
3. **Goods receipts still carry the amount owed.** Payables, supplier
   payments and returns keep working unchanged. An approved difference
   adjusts the receipt's total and amount due, and the supplier balance is
   recomputed.
4. **Statements are computed, not stored.** A statement is built from the
   documents themselves:
   - Customer: sales at their original totals, returns, payments, and
     refunds. Payments are found through the invoice, so debt collections
     appear too.
   - Supplier: goods received (plus any approved difference), returns to the
     supplier, and payments.
   The opening balance is everything before the period. Days are calendar
   days in the business's time zone. Tests check that the closing balance
   equals the stored customer or supplier balance.
5. **Customer groups** are a simple segment (name, description, status),
   unique by name within a business. Groups carry no pricing yet.

## Consequences
- New permission `purchases.approve`, given to owner, admin, manager and
  accountant by the reference-data sync.
- Payables ageing still uses the receipt date. Using the supplier invoice's
  due date is a later step.
- A purchase return larger than the amount still due shows on the supplier
  statement as a credit (a negative balance), while the stored balance stays
  at zero. Supplier credit notes belong to Phase 6 (finance).
