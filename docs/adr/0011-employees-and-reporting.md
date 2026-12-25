# ADR-0011: Employees and reporting — employee records, branch assignments, activity, analytics, exports

- **Status:** Proposed — needs approval by Daljir Technology
- **Date:** 2026-12-28
- **Responsible reviewer:** to be assigned

## Context
Blueprint Phase 7 asks for employee management, permissions, activity logs,
business analytics, reports and exports. The acceptance criterion is:
*reports respect access permissions and reconcile with source records.*
Section 6.11 lists employee profiles, memberships, roles, permissions, branch
and warehouse assignments, employment status and activity history. Section
11 names `employees`, `employee_assignments`, `audit_logs` and
`activity_logs`.

Before this phase, memberships and roles already existed and the audit log
recorded important changes. Nothing recorded the HR side of a person. A
member could act in every branch, and reports had no notion of a person
limited to some branches.

## Decision
1. **One employee per membership.** `employees` holds the code (EMP-0001…,
   per business), job title, department, phone, start date, employment
   status, end date and notes. A record is created whenever someone joins a
   business, and the migration backfills existing members.
2. **Employment status controls access.**
   - Suspended and Left (TERMINATED) disable the membership, so the person
     cannot sign in to that business.
   - Active and On leave keep access.
   - Disabling someone from the team page suspends their employee record.
   - The owner cannot be suspended, and nobody can suspend themselves.
3. **Assignments define a scope.** `employee_assignments` rows point at a
   branch or a warehouse; a CHECK enforces exactly one.
   - An employee with no assignments works everywhere.
   - A branch gives that branch and all its warehouses.
   - A warehouse gives that warehouse, and its branch for selling.
   - Owners, admins and holders of `settings.manage` are never limited.
   The scope is computed in `requireTenant` and kept on the request context.
4. **The scope is enforced on the server.**
   - Writes: recording a sale (POS, sales orders and direct sales all go
     through one recorder), opening a till, a branch expense, receiving
     goods, adjusting stock, and sending a transfer from a warehouse.
   - The sales list.
   - Reports: sales, dashboard, profit and inventory are filtered to the
     scope. Asking for another branch or warehouse gives
     `403 OUT_OF_SCOPE`.
   - Whole-business data gives a scoped member `403 BRANCH_SCOPED`:
     receivables, payables, purchases, expenses, the ledger and the
     activity log.
5. **Activity log.** The existing `audit_logs` table is the activity log. A
   separate `activity_logs` table would hold the same facts twice. It is
   shown business-wide under the new permission `audit.read`, and per
   employee under `employees.read`. Entries are never edited, and changes
   carry before and after states.
6. **Analytics from shared definitions.**
   - Branch comparison and employee performance reuse the profit events
     behind the profit report, plus the sales, returns and expenses
     totals. Their totals equal those reports, and tests check this.
   - Returns are credited to the branch and cashier of the original sale.
7. **Exports.** The CSV is built in the browser from data the person can
   already read, so reading stays the security boundary.
   - The new permission `reports.export` shows the button.
   - Each export is recorded first (`POST /reports/exports`, action
     `report.export`), and nothing downloads if recording fails.
   - Cells that a spreadsheet would run as a formula are written as text.

## Consequences
- New permissions:
  - `employees.read`: manager.
  - `audit.read`: manager, accountant.
  - `reports.export`: manager, accountant.
- Scoped members see fewer reports. A business-wide view needs an
  unassigned employee.
- Payroll is not part of this phase; the blueprint allows it as a separate
  module.
- Reading a single sale by id is not yet limited by scope; lists and reports
  are.
