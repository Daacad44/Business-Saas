# ADR-0017: Smart debt book — customer trust grade and one-click debt reminders

- **Status:** Proposed. Needs approval by Daljir Technology.
- **Date:** 2026-12-28

## Context
Most shops in Somalia sell on credit ("deyn"). The owner decides who to trust from
memory, and chases late payers one by one by phone. Daljir One already records every
debt and payment, enforces credit limits (`checkCreditEligibility`) and can send
WhatsApp and SMS through automation rules. It did not turn that history into advice, and
setting up reminders meant building three rules and templates by hand.

## Decision
1. **Trust grade per customer**, computed from the business's own debt history with that
   customer, in the business's time zone. Nothing is stored; it is worked out on read.
   - A debt is *on time* when its last payment fell on or before the due date, *late*
     otherwise; an open debt past its due date is *overdue*.
   - Score 0–100: 40 + 60 × on-time share of closed debts (60 when none are closed yet),
     minus up to 15 for average days late, minus 25 per overdue debt (up to 60), minus 10
     when a debt is more than 30 days overdue.
   - Grades: GOOD ≥ 80, FAIR ≥ 60, RISKY below, NEW when the customer has had no debt.
   - Each grade comes with its reasons (paid on time, paid late by N days, owes X now), so
     the owner can see why. The rules are deliberately simple; no machine-learning model.
   - A **suggested credit limit**: the average principal the customer has paid back, × 2
     for GOOD, × 1 for FAIR, 0 for RISKY, rounded. It is only a suggestion; the limit
     changes only when someone with `customers.update` applies it.
2. **Where it shows:** a column on the customer list, a card on the customer page, and a
   notice in POS under the chosen customer. POS warns for a RISKY customer, and for a FAIR
   one when the sale is on credit. The warning does not block the sale; the existing
   credit-limit check still does.
3. **One-click debt reminders** (`automation.manage`): three ordinary automation rules
   (2 days before due, on the due day, once overdue) and Somali or English templates, by
   the business's locale, sent by WhatsApp or SMS. They are normal rules, visible and
   editable on the Automation page. Running set-up again switches the channel or turns
   them on or off; it never makes copies, and a template the owner edited is kept.

## Consequences
- The grade only knows this business's history; a customer new to the shop is NEW even if
  they are reliable elsewhere. A shared, cross-business credit profile is a separate
  decision (it needs consent) and is not part of this change.
- WhatsApp reminders outside Meta's 24-hour window need an approved template on the
  business's WhatsApp account; SMS has no such limit.
