# ADR-0002: UUID keys and snake_case, converted in place

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-21
- **Responsible reviewer:** to be assigned

## Context
The first version used cuid text keys and Prisma's default PascalCase tables. The blueprint requires UUID keys and snake_case (10.4, 11.1).

## Decision
Migration `20261222090000` renames everything and maps each old key to `md5(old)::uuid` in the primary key and in all references, inside one transaction. New rows get UUIDv7.

## Alternatives considered
Starting an empty database (loses data); keeping both formats (two conventions forever).

## Consequences
There is no automatic way back: take a backup first. Links saved with old ids stop working. Access tokens issued before the upgrade are renewed automatically.
