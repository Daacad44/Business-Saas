import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct } from "./sales-test-helpers.js";

const app = createApp();
const DAY = 86_400_000;
type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;
type Kpi = { key: string; value: string; previous: string | null; series?: number[] };
const kpi = (rows: Kpi[], key: string) => rows.find((row) => row.key === key);

/** Bought 20 at 6, sold 2 a day at 10 for five days (one of them today), and once 8 days ago. */
async function shop(label: string) {
  const owner = await registerAndOnboard(app, label);
  const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00", costPrice: "6.00" });
  const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: `${label} Wholesale` });
  const receipt = await owner.agent.post("/api/v1/purchases").send({
    supplierId: supplier.body.data.id,
    warehouseId: owner.warehouseId,
    items: [{ productId: product.id, quantity: 20, unitCost: 6 }],
  });
  expect(receipt.status, JSON.stringify(receipt.body)).toBe(201);
  for (const daysAgo of [0, 1, 2, 3, 4, 8]) {
    const sale = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      type: "CASH",
      items: [{ productId: product.id, quantity: 2 }],
    });
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    if (daysAgo) {
      await prisma.sale.update({
        where: { id: sale.body.data.id },
        data: { soldAt: new Date(Date.now() - daysAgo * DAY) },
      });
    }
  }
  return { owner, product };
}

describe("Dashboard overview", () => {
  let data: { owner: Owner; product: { id: string } };
  beforeAll(async () => {
    data = await shop("OvDash");
  });

  it("totals the period, compares with the one before and fills every day", async () => {
    const res = await data.owner.agent.get("/api/v1/overview/dashboard?days=7");
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body.data;
    expect(kpi(body.kpis, "sales")).toMatchObject({ value: "100.00", previous: "20.00" });
    expect(kpi(body.kpis, "sales")!.series).toHaveLength(7);
    expect(kpi(body.kpis, "sales")!.series!.reduce((sum: number, value: number) => sum + value, 0)).toBe(100);
    // Owner sees net profit: 5 × 2 × (10 − 6), no expenses.
    expect(kpi(body.kpis, "netProfit")).toMatchObject({ value: "40.00" });
    expect(kpi(body.kpis, "inventoryValue")!.value).toBe("48.00");
    expect(body.dailySales).toHaveLength(7);
    expect(body.topSelling[0]).toMatchObject({ productId: data.product.id, quantity: "10.000", revenue: "100.00" });
    expect(body.salesByCategory.reduce((sum: number, row: { amount: string }) => sum + Number(row.amount), 0)).toBe(
      100,
    );
    expect(body.recent.length).toBeGreaterThan(0);
    expect(body.recent[0].type).toBe("sale");
  });

  it("needs reports.read, and a member limited to another branch sees none of these sales", async () => {
    const seller = await createLimitedMember(app, data.owner, "OvSeller", ["sales.create"]);
    expect((await seller.agent.get("/api/v1/overview/dashboard")).status).toBe(403);

    const branch = await data.owner.agent
      .post("/api/v1/branches")
      .send({ name: "Second", code: `O${Date.now() % 1000}` });
    const manager = await createLimitedMember(app, data.owner, "OvManager", ["reports.read", "sales.read"]);
    const list = await data.owner.agent.get("/api/v1/employees");
    const employee = list.body.data.find((row: { email: string }) => row.email === manager.email.toLowerCase());
    await data.owner.agent
      .put(`/api/v1/employees/${employee.id}/assignments`)
      .send({ branchIds: [branch.body.data.id] });
    const scoped = await manager.agent.get("/api/v1/overview/dashboard?days=7");
    expect(scoped.status).toBe(200);
    expect(kpi(scoped.body.data.kpis, "sales")!.value).toBe("0.00");
    // Whole-business net profit is replaced by gross profit for limited members.
    expect(kpi(scoped.body.data.kpis, "netProfit")).toBeUndefined();
    expect(kpi(scoped.body.data.kpis, "grossProfit")!.value).toBe("0.00");
    expect(scoped.body.data.recent).toEqual([]);

    // Module cards that are whole-business only are refused to limited members.
    expect((await manager.agent.get("/api/v1/overview/kpis/sales?days=7")).status).toBe(200);
    expect((await manager.agent.get("/api/v1/overview/kpis/finance")).status).toBe(403);
  });
});

describe("Module headlines", () => {
  it("each module returns its cards and checks its own permission", async () => {
    const { owner } = await shop("OvKpis");
    for (const module of ["products", "inventory", "sales", "purchases", "customers", "employees", "finance"]) {
      const res = await owner.agent.get(`/api/v1/overview/kpis/${module}?days=7`);
      expect(res.status, `${module}: ${JSON.stringify(res.body)}`).toBe(200);
      expect(res.body.data.length).toBeGreaterThanOrEqual(4);
    }
    const sales = (await owner.agent.get("/api/v1/overview/kpis/sales?days=7")).body.data;
    expect(kpi(sales, "sales")).toMatchObject({ value: "100.00", previous: "20.00" });
    const purchases = (await owner.agent.get("/api/v1/overview/kpis/purchases?days=7")).body.data;
    expect(kpi(purchases, "purchases")!.value).toBe("120.00");
    expect(kpi(purchases, "goodsReceipts")!.value).toBe("1");
    // Finance posts waiting documents first, like the accounting reports: 5 × 2 × 10 sold this week.
    const finance = (await owner.agent.get("/api/v1/overview/kpis/finance?days=7")).body.data;
    expect(kpi(finance, "income")!.value).toBe("100.00");
    const products = (await owner.agent.get("/api/v1/overview/kpis/products")).body.data;
    expect(kpi(products, "products")!.value).toBe("1");

    expect((await owner.agent.get("/api/v1/overview/kpis/payroll")).status).toBe(403);
    const viewer = await createLimitedMember(app, owner, "OvInventoryOnly", ["inventory.read"]);
    expect((await viewer.agent.get("/api/v1/overview/kpis/inventory")).status).toBe(200);
    expect((await viewer.agent.get("/api/v1/overview/kpis/sales")).status).toBe(403);
    expect((await viewer.agent.get("/api/v1/overview/kpis/finance")).status).toBe(403);
  });
});

describe("Alerts", () => {
  it("counts what needs attention, only for pages the member may open", async () => {
    const owner = await registerAndOnboard(app, "OvAlerts");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00" });
    await prisma.product.update({ where: { id: product.id }, data: { lowStockThreshold: 5 } });
    const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: "Alerts Wholesale" });
    await owner.agent.post("/api/v1/purchases").send({
      supplierId: supplier.body.data.id,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 2, unitCost: 6 }],
    });
    const res = await owner.agent.get("/api/v1/overview/alerts");
    expect(res.status).toBe(200);
    expect(res.body.data.items).toContainEqual({ key: "lowStock", count: 1, href: "/reports/inventory" });

    const seller = await createLimitedMember(app, owner, "OvAlertsSeller", ["sales.create"]);
    const limited = await seller.agent.get("/api/v1/overview/alerts");
    expect(limited.status).toBe(200);
    expect(limited.body.data).toEqual({ total: 0, items: [] });
  });
});
