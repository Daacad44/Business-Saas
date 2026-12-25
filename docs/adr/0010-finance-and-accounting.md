# ADR-0010: Finance and accounting — a double-entry ledger posted from documents

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-27
- **Responsible reviewer:** to be assigned

## Context
Blueprint Phase 6 asks for a chart of accounts, journals, a general ledger,
payments, expenses, receivables, payables and financial statements.
Section 13 adds the rules: double entry, NUMERIC amounts, accounting
periods, closed periods locked, posted journals never edited, corrections
by reversal, and an audit history. The acceptance criterion is: *posted
accounting entries balance and remain auditable.*

Sales, payments, purchases, returns, expenses and stock movements already
exist and already keep their own balances (customer debts, supplier
balances, stock valuation layers). Rewriting each of them to write journal
lines inside its own transaction would touch every money path at once.

## Decision
1. **One posting engine, after the fact.** `packages/database/src/ledger`
   turns finished documents into journal entries. The API and the worker
   share it. Each entry carries a `sourceKey` that is unique per business,
   so a document posts exactly once, however often the engine runs. The
   worker runs it every 3 minutes, and every report runs it first, so a
   report never misses a document.
2. **The database enforces the rules.** Triggers stop any change to a
   posted entry or its lines, and any delete. An entry must be inserted as
   a DRAFT. It can become POSTED only with at least two lines, equal debits
   and credits, totals matching its lines, and a number and posting time.
   A CHECK keeps each line to one side. Amounts are `NUMERIC(14,2)`.
3. **Corrections are reversals.** A reversal is a new posted entry with the
   sides swapped and `reversesId` pointing to the original. An entry is
   reversed at most once, and a reversal is never reversed.
   Expenses and cash-drawer variances can still be edited as documents. For
   those, the key includes a fingerprint of the amount, accounts and date.
   When it changes, the engine reverses the live entry and posts the new
   one.
4. **Monthly periods in the business's time zone.** A month opens when the
   first entry is dated in it. Closing posts pending documents first and
   refuses while there are drafts, failures or an earlier open month. A
   document dated in a closed month posts on the first day of the next open
   month, with a note. Only `settings.manage` reopens, and only the latest
   closed month.
5. **System accounts and payment accounts.** Each business gets 19 system
   accounts (cash, bank, mobile money, receivables, inventory, input tax,
   payables, tax payable, equity, sales, returns, cost of sales, inventory
   gains and losses, purchase variance, cash over/short, general expenses).
   System accounts cannot be archived and keep their codes. Payment
   accounts map payment methods (EVC Plus, Zaad, Sahal, bank, card, cash)
   to ledger accounts; a method belongs to one active account. Expense
   categories may point at their own expense account.
6. **Statements come from posted lines only.** Trial balance, general
   ledger, profit and loss, balance sheet (with earnings to date shown
   apart until a year-end close exists) and cash flow by source.
7. **Ledger health.** It checks the ledger against the sub-ledgers:
   - debits against credits;
   - receivables against unpaid invoices;
   - payables against amounts due on receipts;
   - inventory against the remaining value of the valuation layers;
   - the number of documents still waiting to post.

## Consequences
- New permissions: `accounting.read` (manager, accountant) and
  `accounting.manage` (accountant). Owner and admin hold all permissions.
- The ledger can lag a document by up to one worker run. Reports and
  closing do not lag, because they post first.
- Opening balances entered as stock post against Opening balance equity.
  Other opening balances are a manual journal.
- Not yet built: year-end close into retained earnings, multi-currency,
  bank reconciliation, and budgets.
