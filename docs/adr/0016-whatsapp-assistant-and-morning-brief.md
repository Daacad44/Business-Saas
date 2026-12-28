# ADR-0016: The assistant on WhatsApp, and the morning brief

- **Status:** Proposed. Needs approval by Daljir Technology.
- **Date:** 2026-12-28

## Context
Business owners in Somalia live on WhatsApp. The owner asked for Daljir One to stand out
by being smart and close to how people already work. Two features follow from that:
- asking the assistant from WhatsApp ("iibka maanta?");
- a short summary of yesterday every morning.

The assistant (Phase 9) existed only on the web. The WhatsApp webhook only read delivery
receipts.

## Decision
1. **Who gets answers on WhatsApp**
   - A text message to the business's WhatsApp number is matched to a member of that
     business by phone number: the last nine digits, compared with the phone on their account.
   - Exactly one active member must match. Everyone else (customers, unknown numbers, a
     number shared by several people) gets no reply.
   - The member is answered with the same tools, permissions (`ai.use`) and branch scope
     as on the web. Their tenant context is built by the same function as `requireTenant`.
2. **Recording and replies**
   - Every incoming message is recorded once in `whatsapp_inbound`. WhatsApp may resend a
     webhook; the unique key is (business, WhatsApp message id).
   - The answer runs after the webhook has answered WhatsApp, so it is never kept waiting.
   - The outcome (answered, ignored, failed) is stored on the same row.
   - WhatsApp conversations are assistant conversations with `channel = WHATSAPP`. They
     continue for 24 hours.
   - Proposals (purchase orders) are never carried out from WhatsApp; the reply links to
     the web page to confirm.
3. **Language:** Somali when the message reads Somali, otherwise the business's language.
4. **Morning brief: who and when**
   - Each person chooses whether they want it, and by WhatsApp or email
     (`tenant_memberships.morning_brief`, `morning_brief_channel`).
   - It needs `reports.read`, because it shows sales and profit.
   - The worker runs every 15 minutes. It sends each person's brief once per business day,
     from 07:00 in the business's time zone.
   - A row in `morning_briefs` is claimed before sending, so retries and parallel workers
     never send twice.
5. **Morning brief: content and delivery**
   - It covers yesterday's sales, gross profit, best seller, products at or under their
     low-stock level, debts due today and overdue, and unusual activity waiting for review.
   - WhatsApp only delivers free-form messages to someone who wrote to the number in the last
     24 hours. When WhatsApp fails, the brief goes by email.
6. **Profile:** people can now set their own name and phone (`PATCH /auth/me`), which links
   them to WhatsApp.

## Consequences
- The business must connect WhatsApp Cloud in Settings, Integrations, and subscribe the
  callback URL to **messages** as well as statuses.
- A proactive WhatsApp brief outside the 24-hour window would need an approved message
  template. Until one exists, the brief falls back to email.
- The worker needs `WEB_ORIGIN` for links in the brief.
