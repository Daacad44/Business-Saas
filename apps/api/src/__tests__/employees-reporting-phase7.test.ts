import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct } from "./sales-test-helpers.js";

const app = createApp();

type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;
type Agent = Owner["agent"];

async function employeeId(owner: Owner, email: string) {
  const list = await owner.agent.get("/api/v1/employees");
  expect(list.status).toBe(200);
  const row = list.body.data.find((item: { email: string }) => item.email === email.toLowerCase());
  expect(row, email).toBeTruthy();
  return row.id as string;
}

function sell(agent: Agent, branchId: string, warehouseId: string, productId: string, quantity: number) {
  return agent.post("/api/v1/sales").send({
    branchId,
    warehouseId,
    type: "CASH",
    items: [{ productId, quantity }],
  });
}

/**
 * Two branches. The owner sells 2 at the main branch; a cashier sells 3 at the
 * second branch, of which 1 comes back. Expenses: 5 at main, 4 at the second
 * branch, 2 not tied to a branch.
 */
async function twoBranchBusiness(label: string) {
  const owner = await registerAndOnboard(app, label);
  const branch = await owner.agent.post("/api/v1/branches").send({ name: "Bakaara", code: `BK${Date.now() % 1000}` });
  expect(branch.status, JSON.stringify(branch.body)).toBe(201);
  const warehouse = await owner.agent
    .post("/api/v1/warehouses")
    .send({ branchId: branch.body.data.id, name: "Bakaara store", code: `BKS${Date.now() % 1000}` });
  expect(warehouse.status, JSON.stringify(warehouse.body)).toBe(201);
  const second = { branchId: branch.body.data.id as string, warehouseId: warehouse.body.data.id as string };

  const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00", costPrice: "6.00" });
  await prisma.product.update({ where: { id: product.id }, data: { trackStock: false } });

  const cashier = await createLimitedMember(app, owner, `${label}Cashier`, ["sales.create", "sales.read"]);

  expect((await sell(owner.agent, owner.branchId, owner.warehouseId, product.id, 2)).status).toBe(201);
  const cashierSale = await sell(cashier.agent, second.branchId, second.warehouseId, product.id, 3);
  expect(cashierSale.status, JSON.stringify(cashierSale.body)).toBe(201);
  const back = await owner.agent
    .post(`/api/v1/sales/${cashierSale.body.data.id}/return`)
    .send({ items: [{ saleItemId: cashierSale.body.data.items[0].id, quantity: 1 }] });
  expect(back.status, JSON.stringify(back.body)).toBe(201);

  const category = await owner.agent.post("/api/v1/expense-categories").send({ name: `Rent ${Date.now()}` });
  for (const [amount, branchId] of [
    [5, owner.branchId],
    [4, second.branchId],
    [2, undefined],
  ] as const) {
    const expense = await owner.agent
      .post("/api/v1/expenses")
      .send({ categoryId: category.body.data.id, amount, description: "Costs", branchId });
    expect(expense.status, JSON.stringify(expense.body)).toBe(201);
  }
  return { owner, second, product, cashier };
}

describe("Branch comparison and employee performance", () => {
  let setup: Awaited<ReturnType<typeof twoBranchBusiness>>;
  beforeAll(async () => {
    setup = await twoBranchBusiness("P7Recon");
  });

  it("reconciles with the sales, profit and expenses reports", async () => {
    const { owner, second } = setup;
    const [branches, sales, profit, expenses] = await Promise.all([
      owner.agent.get("/api/v1/reports/branches"),
      owner.agent.get("/api/v1/reports/sales"),
      owner.agent.get("/api/v1/reports/profit"),
      owner.agent.get("/api/v1/reports/expenses"),
    ]);
    expect(branches.status).toBe(200);
    const { rows, totals } = branches.body.data;

    expect(totals.salesTotal).toBe(sales.body.data.totals.revenue);
    expect(totals.returnsTotal).toBe(sales.body.data.totals.returns);
    expect(totals.netSales).toBe(sales.body.data.totals.netRevenue);
    expect(totals.transactionCount).toBe(sales.body.data.totals.transactionCount);
    expect(totals.revenue).toBe(profit.body.data.totals.revenue);
    expect(totals.grossProfit).toBe(profit.body.data.totals.grossProfit);
    expect(totals.expenses).toBe(expenses.body.data.totals.totalSpend);
    expect(totals.unassignedExpenses).toBe("2.00");

    const main = rows.find((row: { branchId: string }) => row.branchId === owner.branchId);
    const bakaara = rows.find((row: { branchId: string }) => row.branchId === second.branchId);
    expect(main).toMatchObject({ transactionCount: 1, salesTotal: "20.00", grossProfit: "8.00", expenses: "5.00" });
    expect(main.operatingProfit).toBe("3.00");
    // 3 sold, 1 back: 20.00 of revenue at a cost of 12.00.
    expect(bakaara).toMatchObject({
      transactionCount: 1,
      salesTotal: "30.00",
      returnsTotal: "10.00",
      netSales: "20.00",
      grossProfit: "8.00",
      expenses: "4.00",
    });
  });

  it("credits each sale to the employee who made it, adding up to the business total", async () => {
    const { owner, cashier } = setup;
    const [report, branches] = await Promise.all([
      owner.agent.get("/api/v1/reports/employees"),
      owner.agent.get("/api/v1/reports/branches"),
    ]);
    expect(report.status).toBe(200);
    const { rows, totals } = report.body.data;
    expect(totals.salesTotal).toBe(branches.body.data.totals.salesTotal);
    expect(totals.netSales).toBe(branches.body.data.totals.netSales);
    expect(totals.grossProfit).toBe(branches.body.data.totals.grossProfit);

    const seller = rows.find((row: { name: string }) => row.name === "P7ReconCashier");
    expect(seller).toMatchObject({ transactionCount: 1, salesTotal: "30.00", returnsCount: 1, netSales: "20.00" });
    expect(seller.employeeCode).toMatch(/^EMP-\d{4}$/);
    expect(cashier.email).toBeTruthy();
  });

  it("is only for people who may read reports", async () => {
    const { cashier } = setup;
    expect((await cashier.agent.get("/api/v1/reports/branches")).status).toBe(403);
    expect((await cashier.agent.get("/api/v1/reports/employees")).status).toBe(403);
  });
});

describe("Branch assignments limit what an employee does and sees", () => {
  it("keeps a branch manager to their own branch", async () => {
    const { owner, second, product } = await twoBranchBusiness("P7Scope");
    const manager = await createLimitedMember(app, owner, "P7ScopeManager", [
      "reports.read",
      "sales.create",
      "sales.read",
      "expenses.create",
      "expenses.read",
      "accounting.read",
    ]);
    const id = await employeeId(owner, manager.email);

    // Unassigned, the manager sees the whole business.
    expect((await manager.agent.get("/api/v1/reports/receivables/aging")).status).toBe(200);

    const assigned = await owner.agent
      .put(`/api/v1/employees/${id}/assignments`)
      .send({ branchIds: [second.branchId] });
    expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
    expect(assigned.body.data.branches).toEqual([{ id: second.branchId, name: "Bakaara" }]);

    // Reports cover only the assigned branch.
    const sales = await manager.agent.get("/api/v1/reports/sales");
    expect(sales.body.data.totals).toMatchObject({ revenue: "30.00", returns: "10.00", transactionCount: 1 });
    const other = await manager.agent.get(`/api/v1/reports/sales?branchId=${owner.branchId}`);
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe("OUT_OF_SCOPE");
    const branches = await manager.agent.get("/api/v1/reports/branches");
    expect(branches.body.data.rows.map((row: { branchId: string }) => row.branchId)).toEqual([second.branchId]);
    expect(branches.body.data.totals.unassignedExpenses).toBe("0.00");
    const profit = await manager.agent.get("/api/v1/reports/profit");
    expect(profit.body.data.totals.grossProfit).toBe("8.00");
    const dashboard = await manager.agent.get("/api/v1/reports/dashboard");
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.data.today.revenue).toBe("20.00");

    // Whole-business figures are closed to them.
    for (const path of [
      "/reports/receivables/aging",
      "/reports/payables",
      "/reports/expenses",
      "/accounting/accounts",
    ]) {
      const response = await manager.agent.get(`/api/v1${path}`);
      expect(response.status, path).toBe(403);
      expect(response.body.error.code, path).toBe("BRANCH_SCOPED");
    }

    // They sell only there, and see only those sales.
    expect((await sell(manager.agent, owner.branchId, owner.warehouseId, product.id, 1)).status).toBe(403);
    expect((await sell(manager.agent, second.branchId, second.warehouseId, product.id, 1)).status).toBe(201);
    const list = await manager.agent.get("/api/v1/sales");
    expect(list.body.data.every((sale: { branchId: string }) => sale.branchId === second.branchId)).toBe(true);
    const ownerList = await owner.agent.get("/api/v1/sales");
    expect(ownerList.body.data.length).toBeGreaterThan(list.body.data.length);

    // Clearing the assignments gives everything back.
    await owner.agent.put(`/api/v1/employees/${id}/assignments`).send({ branchIds: [], warehouseIds: [] });
    expect((await manager.agent.get("/api/v1/reports/receivables/aging")).status).toBe(200);
  });

  it("does not limit owners, and checks the branches belong to the business", async () => {
    const owner = await registerAndOnboard(app, "P7Owner");
    const other = await registerAndOnboard(app, "P7Other");
    const list = await owner.agent.get("/api/v1/employees");
    const self = list.body.data[0];
    expect(self).toMatchObject({ employeeCode: "EMP-0001", unrestricted: true, employmentStatus: "ACTIVE" });
    const response = await owner.agent
      .put(`/api/v1/employees/${self.id}/assignments`)
      .send({ branchIds: [owner.branchId] });
    expect(response.status).toBe(409);

    const member = await createLimitedMember(app, owner, "P7OwnerStaff", ["sales.read"]);
    const id = await employeeId(owner, member.email);
    const foreign = await owner.agent.put(`/api/v1/employees/${id}/assignments`).send({ branchIds: [other.branchId] });
    expect(foreign.status).toBe(404);
    expect((await other.agent.get(`/api/v1/employees/${id}`)).status).toBe(404);
  });
});

describe("Employee records", () => {
  it("updates a profile, and suspending stops access until reinstated, all on the record", async () => {
    const owner = await registerAndOnboard(app, "P7Staff");
    const member = await createLimitedMember(app, owner, "P7StaffSeller", ["sales.read"]);
    const id = await employeeId(owner, member.email);

    const profile = await owner.agent
      .patch(`/api/v1/employees/${id}`)
      .send({ jobTitle: "Cashier", department: "Front shop", phone: "+252610000000", hireDate: "2026-11-01" });
    expect(profile.status, JSON.stringify(profile.body)).toBe(200);
    expect(profile.body.data).toMatchObject({ jobTitle: "Cashier", hireDate: "2026-11-01", employeeCode: "EMP-0002" });

    const suspended = await owner.agent.patch(`/api/v1/employees/${id}`).send({ employmentStatus: "SUSPENDED" });
    expect(suspended.body.data).toMatchObject({ employmentStatus: "SUSPENDED", membershipStatus: "DISABLED" });
    expect((await member.agent.get("/api/v1/sales")).status).toBe(403);

    const back = await owner.agent.patch(`/api/v1/employees/${id}`).send({ employmentStatus: "ACTIVE" });
    expect(back.body.data.membershipStatus).toBe("ACTIVE");
    expect((await member.agent.get("/api/v1/sales")).status).toBe(200);

    const terminated = await owner.agent.patch(`/api/v1/employees/${id}`).send({ employmentStatus: "TERMINATED" });
    expect(terminated.body.data.endedAt).not.toBeNull();

    const history = await owner.agent.get(`/api/v1/activity?entityType=Employee`);
    expect(history.status).toBe(200);
    const actions = history.body.data.map((row: { action: string }) => row.action);
    expect(actions).toEqual(
      expect.arrayContaining(["employee.update", "employee.suspended", "employee.active", "employee.terminated"]),
    );
    const suspension = history.body.data.find((row: { action: string }) => row.action === "employee.suspended");
    expect(suspension.beforeState.employmentStatus).toBe("ACTIVE");
    expect(suspension.afterState.employmentStatus).toBe("SUSPENDED");
  });

  it("refuses to suspend the owner or oneself", async () => {
    const owner = await registerAndOnboard(app, "P7Guard");
    const list = await owner.agent.get("/api/v1/employees");
    const self = list.body.data[0].id;
    expect((await owner.agent.patch(`/api/v1/employees/${self}`).send({ employmentStatus: "SUSPENDED" })).status).toBe(
      403,
    );
    const admin = await createLimitedMember(app, owner, "P7GuardAdmin", ["users.manage"]);
    const adminId = await employeeId(owner, admin.email);
    expect(
      (await admin.agent.patch(`/api/v1/employees/${adminId}`).send({ employmentStatus: "TERMINATED" })).status,
    ).toBe(400);
  });

  it("shows what one employee did", async () => {
    const { owner, cashier } = await twoBranchBusiness("P7Trail");
    const id = await employeeId(owner, cashier.email);
    const trail = await owner.agent.get(`/api/v1/employees/${id}/activity`);
    expect(trail.status).toBe(200);
    expect(trail.body.data.map((row: { action: string }) => row.action)).toContain("sale.create");
    expect(trail.body.data.every((row: { userName: string }) => row.userName === "P7TrailCashier")).toBe(true);
  });
});

describe("Activity log and exports", () => {
  it("shows the business's activity to those allowed, and records exports", async () => {
    const owner = await registerAndOnboard(app, "P7Audit");
    const other = await registerAndOnboard(app, "P7AuditOther");
    const accountant = await createLimitedMember(app, owner, "P7AuditBooks", [
      "audit.read",
      "reports.read",
      "reports.export",
    ]);
    const viewer = await createLimitedMember(app, owner, "P7AuditViewer", ["reports.read"]);

    expect((await viewer.agent.get("/api/v1/activity")).status).toBe(403);
    expect((await viewer.agent.post("/api/v1/reports/exports").send({ report: "sales", rowCount: 3 })).status).toBe(
      403,
    );

    const exported = await accountant.agent
      .post("/api/v1/reports/exports")
      .send({ report: "branch-comparison", rowCount: 2, filters: { startDate: "2026-12-01" } });
    expect(exported.status).toBe(201);

    const log = await accountant.agent.get("/api/v1/activity?action=report.");
    expect(log.status).toBe(200);
    expect(log.body.data[0]).toMatchObject({
      action: "report.export",
      userName: "P7AuditBooks",
      metadata: { report: "branch-comparison", rowCount: 2 },
    });
    expect(log.body.meta.total).toBe(1);

    const filters = await accountant.agent.get("/api/v1/activity/filters");
    expect(filters.body.data.actions).toContain("report.export");

    // Another business sees none of it.
    const foreign = await other.agent.get("/api/v1/activity?action=report.");
    expect(foreign.body.data).toEqual([]);
  });
});
