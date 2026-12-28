# ADR-0018: Mobile money at the till (EVC Plus, ZAAD, Sahal through WaafiPay)

- **Status:** Proposed. Needs approval by Daljir Technology.
- **Date:** 2026-12-28

## Context
Most payments at Somali shops are mobile money. Until now the cashier picked "EVC Plus"
and typed a reference by hand, after the customer had sent money to the merchant number.
Nothing checked that the money arrived. Daljir One already sends WaafiPay payment
prompts (`API_PURCHASE`) for customer debts (ADR-0012), with a worker, retries, and a
manual step for unclear answers.

## Decision
1. **One payment-request engine for both uses.** A payment request now has a `purpose`:
   - `DEBT` (as before): pays a debt and books the debt payment when approved.
   - `POS_SALE`: made at a till session before the sale exists. It has no debt and may
     have no customer. Approval books nothing by itself.

   A database CHECK keeps the two shapes apart: a debt request names its debt and
   customer; a till request names its session.
2. **At the till**, for EVC Plus, ZAAD or Sahal, the cashier enters the customer's number
   and presses "Send to phone".
   - The API sends the prompt at once, in the background, instead of waiting for the
     worker's next 10-second tick. The worker claims requests the same way, so only one
     of them ever sends a request.
   - The till polls the request. The customer approves with their PIN.
   - Only one prompt per till may be waiting at a time.
   - A prompt that has not gone out yet can be cancelled.
3. **The sale is recorded only at checkout.** A tender may name a `paymentRequestId`.
   Inside the checkout transaction, the request is locked and must meet all of these:
   - same business and same till session;
   - `SUCCEEDED`;
   - not used by another sale;
   - exactly the tender's method and amount.

   The payment's reference becomes the provider's transaction id, and the request is
   linked to the sale. Offline sales that arrive later are checked the same way.
4. **Money paid but not in a sale** (the cashier abandoned the cart) stays `SUCCEEDED`
   with no sale. It is marked "Paid at the till but not in a sale yet" on the Mobile
   payments page, where the business can refund it or sell against it.
5. **No clear answer** (`UNKNOWN`) blocks checkout with that tender. A person resolves it
   on the Mobile payments page, as for debts.

## Consequences
- The till needs the internet to prompt a phone; offline, it still takes a hand-typed
  reference as before.
- WaafiPay's reply codes must be confirmed against the merchant documentation before
  going live (as noted in ADR-0012). The sandbox provider covers every outcome in tests.
- A request can now exist without a customer. Event payloads carry `purpose` and may have
  `debtId: null` and `customerId: null`.
