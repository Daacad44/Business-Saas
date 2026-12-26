# ADR-0013: AI and intelligence — insights, forecasting, reorder advice, anomaly detection, business assistant

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-30
- **Responsible reviewer:** to be assigned

## Context
Blueprint Phase 9 asks for an AI business assistant, sales insights,
inventory recommendations, demand forecasting and anomaly detection. Its
acceptance criterion is: *AI outputs respect tenant permissions and critical
actions require authorization.* Section 6.16 adds that AI must not perform
sensitive financial or inventory operations without explicit authorization
and confirmation.

## Decision
1. **The numbers are deterministic, not generated.** Forecasts, reorder
   advice, insights and anomaly findings are computed in code
   (`packages/database/src/intelligence`, `apps/api/src/modules/intelligence`).
   - Every figure can be traced to the ledger, and the same input always
     gives the same answer.
   - Insights reuse the report queries, so they always agree with the
     reports.
   - Demand is the net units sold per day over 56 days in the business
     time zone. The forecast is an exponentially weighted level with
     day-of-week factors.
   - Reorder quantity covers lead time plus cover days, with safety stock
     at z = 1.65 (about 95%). Stock on hand and stock already on order are
     subtracted.
   - Confidence is reported, and is lower when history is short or uneven.
2. **Anomaly detection uses robust statistics.** These are the median and
   the median absolute deviation, so a single bad day does not hide the
   next one.
   - Kinds:
     - revenue spike or drop per branch (|z| ≥ 4, with at least 14 days of
       history);
     - large discounts;
     - sales below cost;
     - void spikes;
     - large stock write-offs;
     - cash drawer variances.
   - Findings are stored with a dedupe key, so re-scanning never
     duplicates them.
   - A person resolves or dismisses each finding, with a note. Both
     actions are audited.
   - The worker scans every 6 hours. "Check now" runs the same scan.
3. **The assistant runs as the user.** It can only call read-only tools,
   and each tool goes through the same permission and branch/warehouse
   scope checks as the matching screen. A tool the user may not use is
   never offered to the model.
4. **Two engines.**
   - A built-in rules engine (English and Somali keyword intents) always
     works.
   - When `ANTHROPIC_API_KEY` is set, Claude is used, with the same tools,
     limited to 5 tool rounds. Any error falls back to the rules engine.
5. **Privacy.** Only the user's question and aggregated tool results
   (totals, product names, counts) are sent to the model.
   - Customer phone numbers and other personal details are never sent.
   - Conversations are stored per user and business, and are not visible
     to other users.
   - A daily message limit per user (`AI_DAILY_MESSAGE_LIMIT`) bounds
     cost.
6. **Critical actions need confirmation.** The assistant can only
   *propose* an action. Today the one action is a draft purchase order.
   - The proposal is stored with a 24-hour expiry and shown as a card.
     Nothing happens until the user presses Confirm.
   - On confirmation the proposal is claimed once (PROPOSED → CONFIRMED,
     conditional update), and the user's permissions are checked again.
   - The order is created as a DRAFT through the normal purchasing code
     and audited (`ai.proposal_confirmed`). Nothing is sent to the
     supplier.
   - The assistant cannot post payments, adjust stock, void sales or
     change prices.
7. **Permission.** A new permission, `ai.use`, gates the assistant. It is
   granted to owner, manager and accountant by default. Insights and
   findings need `reports.read`; stock advice needs `inventory.read`.

## Consequences
- The product works fully without an AI provider. The key only improves
  free-form answers.
- Forecasts are deliberately simple and explainable. A heavier model can
  replace `forecastDemand` later without changing the API.
- New assistant actions must follow the same propose → confirm pattern.
