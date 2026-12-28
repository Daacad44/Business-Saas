# ADR-0020: Business zakat calculator

- **Status:** Proposed. Needs approval by Daljir Technology.
- **Date:** 2026-12-29

## Context
Almost every business owner using Daljir One pays zakat on their trade (zakat al-tijarah)
once a year. Today they gather the figures by hand: cash in the drawer, bank and mobile
wallets, stock, who owes them and whom they owe. The books in Daljir One already hold
every one of these figures.

## Decision
1. **Figures come from the books, on the day.** The ledger is brought up to date first.
   - **Cash**: the ledger balance of the cash, bank and mobile-money accounts, and of every
     payment account.
   - **Stock**: on hand at cost (the inventory valuation layers) and at selling price (the
     variant's or product's price). Both are shown, and the owner picks one. Stock at its
     market value on the zakat day is the common contemporary view; some value it at cost.
   - **Receivables**: open invoices. A customer debt more than 180 days past due is shown
     apart as doubtful and left out unless the owner adds it.
   - **Payables**: what the business owes suppliers on open purchases.
   - The owner may add other zakatable assets (for example cash kept outside the system) and
     other debts due now.
   - The shop, equipment and vehicles are never counted.
2. **The rule:** `zakatable = cash + stock + receivables (+ doubtful if chosen) + other
   assets − payables − other debts`.
   - The **nisab** is the value of 85 g of gold, or 595 g of silver if the owner follows that
     opinion, at a price per gram the owner enters for the day. There is no reliable price
     feed for Somali markets.
   - At or above the nisab, zakat is **2.5%** for a hijri year, or **2.577%** when the
     business keeps a solar year.
   - Below the nisab, or with debts larger than assets, nothing is due.
3. **A saved calculation keeps its figures, choices and result.** A later change in the
   books does not rewrite it. It can be marked as paid (amount and date). Zakat is not a
   business expense, so nothing is posted to the ledger.
   - The page suggests the next zakat date: about 354 days after the last calculation, or
     365 for a solar year.
4. **Permissions:** `accounting.read` to see and try the numbers, `accounting.manage` to save
   and mark paid. Both are audited.
5. **The page says plainly that it is a help, not a fatwa**, and that the owner should ask a
   scholar where unsure.

## Consequences
- Figures are as good as the books: missing purchases or unrecorded cash give a wrong
  result. The ledger health page shows where the books disagree.
- Personal wealth of the owner (outside the business) is not included. The owner can add it
  as "other zakatable assets" if they keep one zakat for both.
