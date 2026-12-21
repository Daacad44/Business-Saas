# ADR-0006: Everyone starts on a free, unlimited `standard` plan

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-21
- **Responsible reviewer:** to be assigned

## Context
Subscriptions need plans, but prices and limits are a business decision that the blueprint does not make.

## Decision
Seed one plan, `standard`: price 0, no limits, all modules. Super Admins create real plans and move tenants. A subscription that has ended makes a business read-only; data is never hidden.

## Alternatives considered
Inventing plans and prices.

## Consequences
Nothing is charged or restricted until plans are created. Invoices and online payment of subscriptions are not built.
