# Daljir One — blueprint status

Updated 2026-12-30. "Done" means built and covered by an automated test.

| Phase | State |
|---|---|
| 0 Engineering foundation | Done, except the open points below |
| 1 SaaS core | Done; acceptance test: one user, several businesses, no cross-tenant access |
| 2 Business configuration | Done |
| 3 Product and inventory | Done; acceptance test: a full day of stock work reconciles with zero issues |
| 4 Sales and POS | Done (ADR-0008) |
| 5 Purchasing and CRM | Done (ADR-0009) |
| 6 Finance and accounting | Done (ADR-0010) |
| 7 Employees and reporting | Done (ADR-0011) |
| 8 Integrations, advanced POS | Done (ADR-0012); WaafiPay codes to confirm on a sandbox account |
| 9 AI | Done (ADR-0013); Claude is used when ANTHROPIC_API_KEY is set |

## Open in phases 0–2
- Row-Level Security (ADR-0004).
- OpenAPI document. The contract is described in `docs/04-API/api-blueprint.md`.
- MFA for privileged accounts; phone sign-in.
- Password reset and invitation emails need SMTP settings. Invitations are still shared as a link.
- Subscription invoices and payments (ADR-0006).
- Admin screens for plans: the API exists, `POST /admin/subscription-plans` and `POST /admin/businesses/:id/subscription`.
- Staging environment, encrypted backups with a tested restore, monitoring: these are set up on the server.

## Still to build, by phase
- **3** Done (ADR-0007). Left for later: stock held per bin (locations are master data only); selling in pack units (Phase 4); choosing a different valuation method after the first movement.
- **4** Quotations, sales orders, voids and refunds, cashier sessions, split payments, EVC Plus / ZAAD / SAHAL as payment methods, offline queue.
- **5** Supplier invoices, purchase requests, customer groups, customer and supplier statements.
- **6** Chart of accounts, balanced journals, periods, trial balance, balance sheet, cash flow, multi-currency.
- **7** Employee records, branch and warehouse scoped permissions, activity log screens, exports.
- **8** Done (ADR-0012). Later: more providers (Premier Wallet, card), inbound order sync for e-commerce.
- **9** Done (ADR-0013). Later: more assistant actions (each must use propose → confirm), a heavier forecasting model.
