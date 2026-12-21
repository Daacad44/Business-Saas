# ADR-0001: One `tenants` table represents a business

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-21
- **Responsible reviewer:** to be assigned

## Context
The blueprint lists both `tenants` and `businesses`, and also says a business is represented by one tenant in the initial architecture (5.1).

## Decision
Keep one table, `tenants`. Tenant-owned rows carry `tenant_id`. In TypeScript the model is still called `Business` and the field `businessId`; Prisma maps the names.

## Alternatives considered
Two tables with a 1:1 relation: every query joins them and nothing is gained until one tenant may own several businesses.

## Consequences
If that ever changes, a `businesses` table is added next to `tenants`. The names in code and database differ; `prisma/schema.prisma` is the dictionary.
