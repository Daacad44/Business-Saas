import { expireReservations } from "@daljir/database";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { registerAndOnboard } from "./purchases-test-helpers.js";

const app = createApp();
type Tenant = Awaited<ReturnType<typeof registerAndOnboard>>;

async function product(tenant: Tenant, body: Record<string, unknown>) {
  const res = await tenant.agent.post("/api/v1/products").send({ sellingPrice: 20, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}

async function adjust(
  tenant: Tenant,
  productId: string,
  quantityDelta: number,
  extra: object = {},
  warehouseId = tenant.warehouseId,
) {
  const res = await tenant.agent.post("/api/v1/inventory/adjustments").send({
    warehouseId,
    reason: "OTHER",
    items: [{ productId, quantityDelta, unitCost: 5, ...extra }],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}

async function sell(tenant: Tenant, items: Array<Record<string, unknown>>) {
  return tenant.agent.post("/api/v1/sales").send({
    branchId: tenant.branchId,
    warehouseId: tenant.warehouseId,
    items: items.map((item) => ({ unitPrice: 20, ...item })),
  });
}

async function level(tenant: Tenant, productId: string) {
  const row = await prisma.stockLevel.findFirst({
    where: { businessId: tenant.businessId, warehouseId: tenant.warehouseId, productId },
  });
  return { quantity: row?.quantity.toFixed(3) ?? "0.000", reserved: row?.reservedQuantity.toFixed(3) ?? "0.000" };
}

async function reconcile(tenant: Tenant) {
  const res = await tenant.agent.post("/api/v1/inventory/reconciliation").send({});
  expect(res.status).toBe(201);
  return res.body.data as { status: string; issueCount: number; issues: Array<{ check: string }> };
}

describe("stock counts", () => {
  it("posts counted differences as one recount adjustment, per batch and per serial", async () => {
    const tenant = await registerAndOnboard(app, "Count");
    const plain = await product(tenant, { name: "Rice", sku: "RICE" });
    const milk = await product(tenant, { name: "Milk", sku: "MILK", trackingMethod: "BATCH" });
    const phone = await product(tenant, { name: "Phone", sku: "PH", trackingMethod: "SERIAL" });
    await adjust(tenant, plain, 10);
    await adjust(tenant, milk, 6, { batches: [{ batchNumber: "M1", expiryDate: "2030-01-01", quantity: 6 }] });
    await adjust(tenant, phone, 2, { serials: ["S1", "S2"] });

    const open = await tenant.agent.post("/api/v1/inventory/counts").send({ warehouseId: tenant.warehouseId });
    expect(open.status, JSON.stringify(open.body)).toBe(201);
    expect(open.body.data.countNumber).toBe("CNT-000001");
    const items = open.body.data.items as Array<{
      id: string;
      productId: string;
      batch: { batchNumber: string } | null;
      expectedQuantity: string;
    }>;
    expect(items).toHaveLength(3);
    const line = (id: string) => items.find((item) => item.productId === id)!;
    expect(line(milk).batch?.batchNumber).toBe("M1");

    // Posting before everything is counted is refused.
    expect((await tenant.agent.post(`/api/v1/inventory/counts/${open.body.data.id}/post`).send({})).status).toBe(409);
    // A serial line is counted by scanning, not by typing a number.
    const typed = await tenant.agent
      .patch(`/api/v1/inventory/counts/${open.body.data.id}/items`)
      .send({ items: [{ id: line(phone).id, countedQuantity: 2 }] });
    expect(typed.status).toBe(400);

    const record = await tenant.agent.patch(`/api/v1/inventory/counts/${open.body.data.id}/items`).send({
      items: [
        { id: line(plain).id, countedQuantity: 8 },
        { id: line(milk).id, countedQuantity: 7 },
        { id: line(phone).id, countedSerials: ["S1", "S3"] },
      ],
    });
    expect(record.status, JSON.stringify(record.body)).toBe(200);
    const recorded = record.body.data.items.find((item: { productId: string }) => item.productId === plain);
    expect(recorded.variance).toBe("-2.000");

    const post = await tenant.agent.post(`/api/v1/inventory/counts/${open.body.data.id}/post`).send({});
    expect(post.status, JSON.stringify(post.body)).toBe(200);
    expect(post.body.data.status).toBe("POSTED");
    expect((await tenant.agent.post(`/api/v1/inventory/counts/${open.body.data.id}/post`).send({})).status).toBe(409);

    expect((await level(tenant, plain)).quantity).toBe("8.000");
    expect((await level(tenant, milk)).quantity).toBe("7.000");
    expect(
      (
        await prisma.batch.findFirstOrThrow({ where: { businessId: tenant.businessId, batchNumber: "M1" } })
      ).quantity.toFixed(3),
    ).toBe("7.000");
    const serials = await prisma.serialNumber.findMany({
      where: { businessId: tenant.businessId },
      orderBy: { serialNumber: "asc" },
    });
    expect(serials.map((s) => [s.serialNumber, s.status])).toEqual([
      ["S1", "IN_STOCK"],
      ["S2", "WRITTEN_OFF"],
      ["S3", "IN_STOCK"],
    ]);
    const adjustment = await prisma.stockAdjustment.findUniqueOrThrow({
      where: { id: post.body.data.adjustmentId },
      include: { items: true },
    });
    expect(adjustment.reason).toBe("RECOUNT");
    expect(adjustment.items).toHaveLength(4); // rice, milk, phone out, phone in
    expect((await reconcile(tenant)).status).toBe("OK");
  });

  it("uses the system quantity at posting time, so sales during the count are not counted twice", async () => {
    const tenant = await registerAndOnboard(app, "CountLive");
    const id = await product(tenant, { name: "Sugar", sku: "SUG" });
    await adjust(tenant, id, 10);
    const open = await tenant.agent
      .post("/api/v1/inventory/counts")
      .send({ warehouseId: tenant.warehouseId, productIds: [id] });
    expect((await sell(tenant, [{ productId: id, quantity: 2 }])).status).toBe(201);
    await tenant.agent
      .patch(`/api/v1/inventory/counts/${open.body.data.id}/items`)
      .send({ items: [{ id: open.body.data.items[0].id, countedQuantity: 8 }] });
    const post = await tenant.agent.post(`/api/v1/inventory/counts/${open.body.data.id}/post`).send({});
    expect(post.status).toBe(200);
    expect(post.body.data.items[0].postedSystemQuantity).toBe("8.000");
    expect((await level(tenant, id)).quantity).toBe("8.000");
  });

  it("is invisible to other businesses", async () => {
    const a = await registerAndOnboard(app, "CountA");
    const b = await registerAndOnboard(app, "CountB");
    const id = await product(a, { name: "Oil", sku: "OIL" });
    await adjust(a, id, 1);
    const open = await a.agent.post("/api/v1/inventory/counts").send({ warehouseId: a.warehouseId });
    expect((await b.agent.get(`/api/v1/inventory/counts/${open.body.data.id}`)).status).toBe(404);
    expect((await b.agent.post(`/api/v1/inventory/counts/${open.body.data.id}/post`).send({})).status).toBe(404);
    expect((await b.agent.post("/api/v1/inventory/counts").send({ warehouseId: a.warehouseId })).status).toBe(404);
  });
});

describe("reservations", () => {
  it("reserved stock cannot be sold or reserved twice, and comes back on release or expiry", async () => {
    const tenant = await registerAndOnboard(app, "Reserve");
    const id = await product(tenant, { name: "Cement", sku: "CEM" });
    await adjust(tenant, id, 10);

    const reserve = (quantity: number, extra: object = {}) =>
      tenant.agent
        .post("/api/v1/inventory/reservations")
        .send({ warehouseId: tenant.warehouseId, productId: id, quantity, ...extra });
    const first = await reserve(7);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((await level(tenant, id)).reserved).toBe("7.000");
    expect((await reserve(4)).status).toBe(409);
    expect((await sell(tenant, [{ productId: id, quantity: 4 }])).status).toBe(409);
    expect((await sell(tenant, [{ productId: id, quantity: 3 }])).status).toBe(201);

    expect(
      (await tenant.agent.post(`/api/v1/inventory/reservations/${first.body.data.id}/release`).send({})).status,
    ).toBe(200);
    expect(
      (await tenant.agent.post(`/api/v1/inventory/reservations/${first.body.data.id}/release`).send({})).status,
    ).toBe(409);
    expect((await level(tenant, id)).reserved).toBe("0.000");

    const soon = await reserve(2, { expiresAt: new Date(Date.now() + 60_000).toISOString() });
    expect(soon.status).toBe(201);
    const result = await expireReservations(prisma, new Date(Date.now() + 120_000));
    expect(result.expired).toBeGreaterThanOrEqual(1);
    expect((await prisma.inventoryReservation.findUniqueOrThrow({ where: { id: soon.body.data.id } })).status).toBe(
      "EXPIRED",
    );
    expect((await level(tenant, id)).reserved).toBe("0.000");
    // Running it again changes nothing.
    await expireReservations(prisma, new Date(Date.now() + 120_000));
    expect((await level(tenant, id)).reserved).toBe("0.000");
    expect((await reconcile(tenant)).status).toBe("OK");
  });
});

describe("warehouse locations", () => {
  it("keeps codes unique per warehouse and the tree free of loops", async () => {
    const tenant = await registerAndOnboard(app, "Locations");
    const create = (body: object) =>
      tenant.agent.post("/api/v1/inventory/locations").send({ warehouseId: tenant.warehouseId, ...body });
    const zone = await create({ code: "A", name: "Zone A", type: "ZONE" });
    expect(zone.status).toBe(201);
    const bin = await create({ code: "A-01", name: "Bin 1", parentId: zone.body.data.id });
    expect(bin.status).toBe(201);
    expect((await create({ code: "A", name: "Again" })).status).toBe(409);
    const loop = await tenant.agent
      .patch(`/api/v1/inventory/locations/${zone.body.data.id}`)
      .send({ parentId: bin.body.data.id });
    expect(loop.status).toBe(400);
    const list = await tenant.agent.get("/api/v1/inventory/locations").query({ warehouseId: tenant.warehouseId });
    expect(list.body.data).toHaveLength(2);
  });
});

describe("reconciliation (Phase 3 acceptance: stock balances reconcile with ledger movements)", () => {
  it("finds nothing after a full day of stock work, and finds a balance edited behind the ledger's back", async () => {
    const tenant = await registerAndOnboard(app, "Reconcile");
    const wh2 = await tenant.agent
      .post("/api/v1/warehouses")
      .send({ branchId: tenant.branchId, name: "Store 2", code: "WH2" });
    const supplier = await tenant.agent.post("/api/v1/suppliers").send({ name: "Main Supplier" });
    const rice = await product(tenant, { name: "Rice", sku: "R" });
    const milk = await product(tenant, { name: "Milk", sku: "M", trackingMethod: "BATCH" });
    const phone = await product(tenant, { name: "Phone", sku: "P", trackingMethod: "SERIAL" });
    const kit = await product(tenant, { name: "Kit", sku: "K", isBundle: true, trackStock: false });
    await tenant.agent
      .put(`/api/v1/catalog/products/${kit}/bundle-items`)
      .send({ items: [{ productId: rice, quantity: 2 }] });

    const purchase = await tenant.agent.post("/api/v1/purchases").send({
      supplierId: supplier.body.data.id,
      warehouseId: tenant.warehouseId,
      items: [
        { productId: rice, quantity: 50, unitCost: 2 },
        {
          productId: milk,
          quantity: 20,
          unitCost: 1,
          batches: [{ batchNumber: "B1", expiryDate: "2030-01-01", quantity: 20 }],
        },
        { productId: phone, quantity: 3, unitCost: 80, serials: ["P1", "P2", "P3"] },
      ],
    });
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(201);

    const sale = await sell(tenant, [
      { productId: rice, quantity: 5 },
      { productId: milk, quantity: 4 },
      { productId: phone, quantity: 1, serials: ["P1"] },
      { productId: kit, quantity: 2 },
    ]);
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const saleItems = await prisma.saleItem.findMany({ where: { saleId: sale.body.data.id } });
    const ret = await tenant.agent.post(`/api/v1/sales/${sale.body.data.id}/return`).send({
      items: saleItems.map((item) => ({
        saleItemId: item.id,
        quantity: 1,
        ...(item.productId === phone ? { serials: ["P1"] } : {}),
      })),
    });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);

    const transfer = await tenant.agent.post("/api/v1/inventory/transfers").send({
      fromWarehouseId: tenant.warehouseId,
      toWarehouseId: wh2.body.data.id,
      items: [
        { productId: milk, quantity: 3 },
        { productId: phone, quantity: 1, serials: ["P2"] },
      ],
    });
    expect(transfer.status, JSON.stringify(transfer.body)).toBe(201);
    // Mid-transit the books still reconcile.
    expect((await reconcile(tenant)).status).toBe("OK");
    expect(
      (await tenant.agent.post(`/api/v1/inventory/transfers/${transfer.body.data.id}/receive`).send({})).status,
    ).toBe(200);

    await adjust(tenant, rice, -3);
    await tenant.agent
      .post("/api/v1/inventory/reservations")
      .send({ warehouseId: tenant.warehouseId, productId: rice, quantity: 4 });
    const purchaseItems = await prisma.purchaseItem.findMany({ where: { purchaseId: purchase.body.data.id } });
    const supplierReturn = await tenant.agent.post(`/api/v1/purchases/${purchase.body.data.id}/returns`).send({
      items: [{ purchaseItemId: purchaseItems.find((item) => item.productId === milk)!.id, quantity: 2 }],
    });
    expect(supplierReturn.status, JSON.stringify(supplierReturn.body)).toBe(201);

    const clean = await reconcile(tenant);
    expect(clean.issues).toEqual([]);
    expect(clean.status).toBe("OK");

    // Someone edits a balance directly in the database.
    await prisma.stockLevel.updateMany({
      where: { businessId: tenant.businessId, warehouseId: tenant.warehouseId, productId: rice },
      data: { quantity: { increment: 1 } },
    });
    const dirty = await reconcile(tenant);
    expect(dirty.status).toBe("MISMATCH");
    expect(dirty.issues.map((issue) => issue.check).sort()).toEqual(["BALANCE_VS_COST_LAYERS", "BALANCE_VS_LEDGER"]);
    const history = await tenant.agent.get("/api/v1/inventory/reconciliation");
    expect(history.body.data[0].status).toBe("MISMATCH");
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
