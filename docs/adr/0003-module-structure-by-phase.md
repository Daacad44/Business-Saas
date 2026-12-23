# ADR-0003: Modules move to domain/application/infrastructure/presentation phase by phase

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-21
- **Responsible reviewer:** to be assigned

## Context
Blueprint 22.1 fixes the inside of a module. The 14 modules that existed before it use flat `*.service.ts` / `*.routes.ts` files that also contain database access.

## Decision
New modules use the approved structure from the start (`subscriptions`, `business-templates`). An older module is restructured in the phase that extends it: products and inventory in Phase 3, sales in Phase 4, purchasing and customers in Phase 5, expenses in Phase 6, reports in Phase 7.

## Alternatives considered
Moving every file at once: a very large change with no benefit to users and no feature work to test it against.

## Consequences
Two structures exist until Phase 7. No new flat module may be added.
