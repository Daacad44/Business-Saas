# ADR-0012: Integrations — payment providers, messaging, webhooks, external API, offline sync

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-29
- **Responsible reviewer:** to be assigned

## Context
Blueprint Phase 8 asks for payment provider adapters, messaging
integrations, webhooks, external APIs and better offline synchronisation.
The acceptance criterion is: *integrations are secure, observable and
retry-safe.* Section 11 names `api_keys`, `webhooks`, `webhook_deliveries`,
`integration_accounts` and `external_references`.

## Decision
1. **Integration accounts.** A business connects its own providers:
   WaafiPay (EVC Plus, Zaad, Sahal), a sandbox, WhatsApp Business Cloud and
   an HTTP SMS gateway. There is one account per provider.
   - Secrets are encrypted with AES-256-GCM using
     `INTEGRATIONS_ENCRYPTION_KEY` and are never returned; the API reports
     only which secrets are set.
   - Without a key, production answers 503 and the worker skips
     integrations. Development uses a fixed key so it runs without setup.
2. **Payment requests ask a customer to pay a debt** from their wallet. The
   shared engine lives in `packages/database/src/integrations`, used by both
   API and worker.
   - One open request per debt, so nobody is prompted twice.
   - Each request is claimed with a conditional update (PENDING →
     PROCESSING), so two workers never send it twice.
   - The provider's answer is classified:
     - **SUCCEEDED:** the debt payment and the SUCCEEDED state are written
       in one transaction. That transaction can only start from
       PROCESSING or UNKNOWN with no payment attached, so the money is
       booked once.
     - **FAILED:** declined. Nothing is booked.
     - **RETRY:** busy before charging. Retried with growing waits (30s,
       1m, 2m, 4m), then FAILED.
     - **UNKNOWN:** timeout or an unreadable reply. The customer may have
       paid, so nothing is retried automatically. A person settles it from
       the provider's records, as paid (booked once) or not paid.
   - A request left PROCESSING past its lease (a worker died mid-call)
     becomes UNKNOWN for the same reason.
   - If the debt was settled meanwhile, a paid request is marked paid but
     not booked, with a note to refund or apply it by hand.
   - Collecting money against a debt now has one implementation
     (`applyDebtPayment`), used by "record payment" and by providers.
3. **WaafiPay adapter.** It follows the merchant API_PURCHASE call: the
   customer approves on the phone and the call returns with the answer.
   Response codes other than approval are treated conservatively. **Confirm
   the codes against WaafiPay's merchant documentation and a sandbox account
   before taking real payments.**
4. **Messaging.**
   - When a business connects WhatsApp or SMS, its notifications go out
     under its own account; otherwise the platform's account is used.
   - WhatsApp delivery receipts arrive at an unguessable per-account URL.
     They are checked against the app secret (`X-Hub-Signature-256` over
     the raw body), and update only that business's messages.
5. **Webhooks (outbox pattern).**
   - Events are written to `integration_events` in the same transaction as
     the change, so an event exists if and only if the change committed:
     `sale.completed`, `sale.returned`, `payment.received`,
     `payment_request.succeeded`, `payment_request.failed`,
     `customer.created`.
   - The worker fans events out to subscribed endpoints and delivers each
     once per endpoint (unique endpoint + event).
   - Each delivery is signed: `Daljir-Signature: t=…,v1=HMAC-SHA256(secret,
     "t.body")`. The call has a 10-second timeout.
   - Retries back off 30s × 4ⁿ up to 12h, for 8 attempts, then DEAD.
   - An endpoint that fails 25 times in a row is switched off.
   - Only HTTPS to public addresses is allowed. The host is resolved and
     checked at registration and before every delivery (DNS rebinding);
     private addresses are allowed only outside production.
   - Every attempt is recorded with its status, time and response.
     Deliveries can be resent.
6. **External API** at `/api/ext/v1`.
   - Authenticated only with API keys (`dj_<prefix>_<secret>`; only a
     SHA-256 hash is stored and the key is shown once).
   - Rate limited per key.
   - A key acts as its creator, limited to its scopes AND the creator's
     current permissions and branch assignments, so it never outranks or
     outlives that person.
   - Writes are idempotent and audited with the key's id.
   - The contract is separate from the internal endpoints, so the web app
     can change without breaking integrators.
7. **Offline POS.**
   - A failing offline sale backs off (15s doubling to 10m) instead of
     blocking the queue. Reconnecting or "sync now" tries everything.
   - The Web Locks API stops two tabs from syncing at once.
   - Tills report a heartbeat (when they last synced, how many sales they
     still hold), shown on the tills page.
   - The saved catalogue refreshes every 10 minutes and on reconnect, and
     its age is shown offline.

## Consequences
- New permission `integrations.manage` (owner and admin).
- New environment variables:
  - `INTEGRATIONS_ENCRYPTION_KEY`: required in production, and the same
    value in API and worker.
  - `WEBHOOKS_ALLOW_PRIVATE`
  - `API_KEY_RATE_LIMIT_PER_MINUTE`
- Payment requests and webhooks run in the worker; without the worker they
  stay waiting.
- The rate limit is per API process; with several API instances it should
  move to Redis.
- `external_references` is not needed yet: provider references are stored
  on the payment request.
