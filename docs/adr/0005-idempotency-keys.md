# ADR-0005: Idempotency keys stored per tenant

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-21
- **Responsible reviewer:** to be assigned

## Context
Money and stock requests must be safe to repeat (14.3).

## Decision
Clients send `Idempotency-Key`. The first request claims `(tenant, key)`; its successful response is stored for 48 hours and replayed. A different body under the same key is 422; a request still running is 409. The web client keeps one key per action until the outcome is known.

## Alternatives considered
Redis (can lose keys when memory runs out); unique business references (every operation needs its own rule).

## Consequences
If the API dies between saving a sale and storing the response, a retry gets 409 and the user must check the sale list. That is deliberate: running it again could sell twice.
