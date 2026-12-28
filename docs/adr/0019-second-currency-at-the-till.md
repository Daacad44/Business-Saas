# ADR-0019: A second currency at the till (USD and Somali shillings)

- **Status:** Proposed. Needs approval by Daljir Technology.
- **Date:** 2026-12-28

## Context
In Somalia prices are mostly in US dollars, but there are no dollar coins. Small change,
and many small purchases, are paid in Somali shillings (in Somaliland, Somaliland
shillings). Cashiers work out the shilling amount and the change in their heads, at a rate
that moves from day to day. Daljir One knew one currency per business.

## Decision
1. **The books stay in one currency** (the business's base currency, usually USD). Every
   payment's `amount`, every report, debt and drawer total is in the base currency.
2. **A business may name one second currency** (SOS, SLSH, KES, ETB, DJF, or USD where the
   base is something else). It also sets:
   - the rate: units of the second currency for one base unit (27,500 Sh to the dollar);
   - the smallest note used for change (for example 1,000 Sh).

   Each rate is a new `exchange_rates` row, kept so that old sales keep the rate they were
   made at. Owners, and people with `pos.manage`, set the rate. Every member can read it.
3. **Cash only.** Only a cash tender may be in the second currency. Mobile money and cards
   are charged in the base currency.
   - The till sends the amount in that currency and the rate it showed.
   - The API converts the amount to the base currency, to the cent (round half up), then
     settles as usual.
   - The payment keeps `tenderCurrency`, `tenderAmount` (what was handed over) and
     `exchangeRate`.
4. **What the till shows:**
   - The total in both currencies. The second-currency figure is rounded **up** to the
     note, so a customer who pays it is never short.
   - Change in both currencies. The second-currency figure is rounded to the **nearest**
     note.
   - The receipt prints both, with the rate.
5. **Rate checks:**
   - Online, a sale must use today's rate. Otherwise the API answers 409 `RATE_CHANGED` with
     the new rate, and the cashier checks the amount with the customer.
   - An offline sale may use any rate the business has set, because the till used the last
     one it saw. A rate the business never set becomes a conflict for a manager.
   - A currency the business does not take is refused: 409 `CURRENCY_NOT_ACCEPTED`.

## Consequences
- The drawer's expected cash is in the base currency, at the rates of the sales. When it is
  closed, shillings in the drawer are counted at today's rate. A later change may count
  each currency separately.
- The rate is entered by hand. There is no reliable public feed for the street rate in
  Mogadishu or Hargeisa, and the business's own rate is the one that matters.
- A database CHECK makes sure a payment in another currency always has both its amount
  and its rate.
