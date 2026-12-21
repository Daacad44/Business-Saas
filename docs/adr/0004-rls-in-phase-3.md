# ADR-0004: PostgreSQL Row-Level Security follows as a separate step

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-21
- **Responsible reviewer:** to be assigned

## Context
Blueprint 5.4 asks for RLS as defence in depth. Today isolation rests on a server-derived tenant, a tenant filter in every query, and isolation tests.

## Decision
Add RLS on its own. Every query must run in a transaction that first sets the tenant, the API needs a database role without BYPASSRLS, and the worker and Super Admin need audited exceptions.

## Alternatives considered
Switching policies on now: the API connects as the table owner, so the policies would be ignored and give false confidence.

## Consequences
Until then a query that forgets its tenant filter is caught by review and tests only, not by the database.
