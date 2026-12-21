# Daljir One — blueprint status

Updated 2026-12-21. "Done" means built and covered by an automated test.

| Phase | State |
|---|---|
| 0 Engineering foundation | Done, except the open points below |
| 1 SaaS core | Done; acceptance test: one user, several businesses, no cross-tenant access |
| 2 Business configuration | Done |
| 3 Product and inventory | Partly, from before the blueprint |
| 4 Sales and POS | Partly |
| 5 Purchasing and CRM | Partly |
| 6 Finance and accounting | Only expenses, receivables and payables |
| 7 Employees and reporting | Roles and basic reports |
| 8 Integrations, advanced POS | Not started (message drivers exist) |
| 9 AI | Not started |

## Open in phases 0–2
- Row-Level Security (ADR-0004).
- Zod 3 has advisory GHSA-mrhx-c7xc-m3w5 (memory use on very large lists). The fix needs Zod 4, a breaking upgrade. CI ignores this one advisory; request bodies are capped at 1 MB. Upgrade early in Phase 3.
- OpenAPI document. The contract is described in `docs/04-API/api-blueprint.md`.
- MFA for privileged accounts; phone sign-in.
- Password reset and invitation emails need SMTP settings. Invitations are still shared as a link.
- Subscription invoices and payments (ADR-0006).
- Admin screens for plans: the API exists, `POST /admin/subscription-plans` and `POST /admin/businesses/:id/subscription`.
- Staging environment, encrypted backups with a tested restore, monitoring: these are set up on the server.

## Still to build, by phase
- **3** Brands, images, several barcodes, bundles, attributes; stock counts; reservations; batch and serial quantities tied to the ledger; FIFO valuation; warehouse zones; a reconciliation check. Templates already store tracking and attribute defaults that nothing reads yet.
- **4** Quotations, sales orders, voids and refunds, cashier sessions, split payments, EVC Plus / ZAAD / SAHAL as payment methods, offline queue.
- **5** Supplier invoices, purchase requests, customer groups, customer and supplier statements.
- **6** Chart of accounts, balanced journals, periods, trial balance, balance sheet, cash flow, multi-currency.
- **7** Employee records, branch and warehouse scoped permissions, activity log screens, exports.
