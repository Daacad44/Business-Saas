-- CreateEnum
CREATE TYPE "EmploymentStatus" AS ENUM ('ACTIVE', 'ON_LEAVE', 'SUSPENDED', 'TERMINATED');
-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "employee_code" TEXT NOT NULL,
    "job_title" TEXT,
    "department" TEXT,
    "phone" TEXT,
    "hire_date" DATE,
    "employment_status" "EmploymentStatus" NOT NULL DEFAULT 'ACTIVE',
    "ended_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);
-- CreateTable
CREATE TABLE "employee_assignments" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "branch_id" UUID,
    "warehouse_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employee_assignments_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE UNIQUE INDEX "employees_membership_id_key" ON "employees"("membership_id");
-- CreateIndex
CREATE INDEX "employees_tenant_id_idx" ON "employees"("tenant_id");
-- CreateIndex
CREATE UNIQUE INDEX "employees_tenant_id_employee_code_key" ON "employees"("tenant_id", "employee_code");
-- CreateIndex
CREATE INDEX "employee_assignments_tenant_id_idx" ON "employee_assignments"("tenant_id");
-- CreateIndex
CREATE UNIQUE INDEX "employee_assignments_employee_id_branch_id_key" ON "employee_assignments"("employee_id", "branch_id");
-- CreateIndex
CREATE UNIQUE INDEX "employee_assignments_employee_id_warehouse_id_key" ON "employee_assignments"("employee_id", "warehouse_id");
-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "tenant_memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- AddForeignKey
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- An assignment is to a branch or to a warehouse, never both or neither.
ALTER TABLE "employee_assignments" ADD CONSTRAINT "employee_assignments_one_target_check"
  CHECK (("branch_id" IS NULL) <> ("warehouse_id" IS NULL));

-- Every existing membership gets an employee record, numbered in joining order.
INSERT INTO "employees" ("id", "tenant_id", "membership_id", "employee_code", "employment_status", "hire_date", "updated_at")
SELECT
  gen_random_uuid(),
  m."tenant_id",
  m."id",
  'EMP-' || LPAD(ROW_NUMBER() OVER (PARTITION BY m."tenant_id" ORDER BY m."created_at", m."id")::text, 4, '0'),
  CASE WHEN m."status" = 'ACTIVE' THEN 'ACTIVE'::"EmploymentStatus" ELSE 'SUSPENDED'::"EmploymentStatus" END,
  m."created_at"::date,
  CURRENT_TIMESTAMP
FROM "tenant_memberships" m;
