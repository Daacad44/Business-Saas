import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { registerAndOnboard } from "./purchases-test-helpers.js";

/**
 * Phase 3 inventory engine: costing (FIFO / weighted average), batches,
 * serial numbers, bundles, and how they flow through receipts, sales,
 * returns, transfers and adjustments.
 */

const app = createApp();
type Tenant = Awaited<ReturnType<typeof registerAndOnboard>>;

async function product(tenant: Tenant, body: Record<string, unknown>) {
  const res = await tenant.agent.post("/api/v1/products").send({ sellingPrice: 20, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}

async function receive(tenant: Tenant, productId: string, quantity: number, unitCost: number, extra: object = {}) {
  const res = await tenant.agent.post("/api/v1/inventory/adjustments").send({
    warehouseId: tenant.warehouseId,
    reason: "OTHER",
    items: [{ productId, quantityDelta: quantity, unitCost, ...extra }],
  });
  return res;
}

async function sell(tenant: Tenant, items: Array<Record<string, unknown>>, warehouseId = tenant.warehouseId) {
  return tenant.agent.post("/api/v1/sales").send({
    branchId: tenant.branchId,
    warehouseId,
    items: items.map((item) => ({ unitPrice: 20, ...item })),
  });
}

async function setMethod(tenant: Tenant, method: "FIFO" | "WEIGHTED_AVERAGE") {
  const res = await tenant.agent
    .patch("/api/v1/businesses/current/settings")
    .send({ inventoryValuationMethod: method });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

async function valuation(tenant: Tenant) {
  const res = await tenant.agent.get("/api/v1/inventory/stock-levels/valuation");
  expect(res.status).toBe(200);
  return res.body.data;
}

async function level(tenant: Tenant, productId: string, warehouseId = tenant.warehouseId) {
  const row = await prisma.stockLevel.findFirst({ where: { businessId: tenant.businessId, warehouseId, productId } });
  return row?.quantity.toFixed(3) ?? "0.000";
}

describe("costing", () => {
  it("FIFO: an issue costs what its own layers cost, and what is left is valued at the newer cost", async () => {
    const tenant = await registerAndOnboard(app, "CostFifo");
    await setMethod(tenant, "FIFO");
    const id = await product(tenant, { name: "Oil", sku: "OIL" });
    expect((await receive(tenant, id, 10, 5)).status).toBe(201);
    expect((await receive(tenant, id, 10, 7)).status).toBe(201);

    const sale = await sell(tenant, [{ productId: id, quantity: 15 }]);
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.body.data.id } });
    // (10 x 5 + 5 x 7) / 15
    expect(item.costPriceSnapshot?.toFixed(4)).toBe("5.6667");

    const value = await valuation(tenant);
    expect(value.totalValue ?? value.totalValuation).toBe("35.00");
  });

  it("weighted average: an issue costs the average, and the rest keeps it", async () => {
    const tenant = await registerAndOnboard(app, "CostWac");
    const id = await product(tenant, { name: "Sugar", sku: "SUG" });
    await receive(tenant, id, 10, 5);
    await receive(tenant, id, 10, 7);

    const sale = await sell(tenant, [{ productId: id, quantity: 15 }]);
    expect(sale.status).toBe(201);
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.body.data.id } });
    expect(item.costPriceSnapshot?.toFixed(4)).toBe("6.0000");
    const value = await valuation(tenant);
    expect(value.totalValue ?? value.totalValuation).toBe("30.00");

    // Selling the rest leaves exactly zero value, not a rounding crumb.
    expect((await sell(tenant, [{ productId: id, quantity: 5 }])).status).toBe(201);
    const layers = await prisma.inventoryValuationLayer.aggregate({
      where: { businessId: tenant.businessId, productId: id },
      _sum: { remainingValue: true, remainingQuantity: true },
    });
    expect(layers._sum.remainingQuantity?.toFixed(3)).toBe("0.000");
    expect(layers._sum.remainingValue?.toFixed(4)).toBe("0.0000");
  });

  it("the valuation method cannot change after the first stock movement", async () => {
    const tenant = await registerAndOnboard(app, "CostLock");
    const id = await product(tenant, { name: "Tea", sku: "TEA" });
    await receive(tenant, id, 1, 1);
    const res = await tenant.agent
      .patch("/api/v1/businesses/current/settings")
      .send({ inventoryValuationMethod: "FIFO" });
    expect(res.status).toBe(409);
  });

  it("a customer return comes back at the cost it left with", async () => {
    const tenant = await registerAndOnboard(app, "CostReturn");
    const id = await product(tenant, { name: "Rice", sku: "RICE" });
    await receive(tenant, id, 10, 4);
    const sale = await sell(tenant, [{ productId: id, quantity: 4 }]);
    const saleItem = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.body.data.id } });
    await receive(tenant, id, 10, 10); // cost moves to 7 average

    const ret = await tenant.agent
      .post(`/api/v1/sales/${sale.body.data.id}/return`)
      .send({ items: [{ saleItemId: saleItem.id, quantity: 4 }] });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { businessId: tenant.businessId, type: "RETURN_IN" },
    });
    expect(movement.unitCost?.toFixed(4)).toBe("4.0000");
  });
});

describe("batches", () => {
  it("receipts need a batch, sales take the batch that expires first, and expired stock is not sold", async () => {
    const tenant = await registerAndOnboard(app, "Batches");
    const id = await product(tenant, { name: "Milk", sku: "MILK", trackingMethod: "BATCH" });

    expect((await receive(tenant, id, 5, 1)).status).toBe(400);

    const later = await receive(tenant, id, 5, 1, {
      batches: [{ batchNumber: "LATE", expiryDate: "2031-01-01", quantity: 5 }],
    });
    expect(later.status, JSON.stringify(later.body)).toBe(201);
    await receive(tenant, id, 5, 1, { batches: [{ batchNumber: "SOON", expiryDate: "2030-01-01", quantity: 5 }] });
    await receive(tenant, id, 3, 1, { batches: [{ batchNumber: "OLD", expiryDate: "2020-01-01", quantity: 3 }] });

    expect((await sell(tenant, [{ productId: id, quantity: 7 }])).status).toBe(201);
    const batches = await prisma.batch.findMany({ where: { businessId: tenant.businessId, productId: id } });
    const qty = Object.fromEntries(batches.map((batch) => [batch.batchNumber, batch.quantity.toFixed(3)]));
    expect(qty).toEqual({ SOON: "0.000", LATE: "3.000", OLD: "3.000" });

    // Only 3 unexpired units are left; the expired batch does not count.
    expect((await sell(tenant, [{ productId: id, quantity: 4 }])).status).toBe(409);
    // Naming the expired batch is refused for a sale too.
    expect(
      (await sell(tenant, [{ productId: id, quantity: 1, batches: [{ batchNumber: "OLD", quantity: 1 }] }])).status,
    ).toBe(409);
    // ...but it can be written off.
    const writeOff = await tenant.agent.post("/api/v1/inventory/adjustments").send({
      warehouseId: tenant.warehouseId,
      reason: "EXPIRY",
      items: [{ productId: id, quantityDelta: -3, batches: [{ batchNumber: "OLD", quantity: 3 }] }],
    });
    expect(writeOff.status, JSON.stringify(writeOff.body)).toBe(201);
    expect(await level(tenant, id)).toBe("3.000");
  });

  it("a transfer arrives in a batch with the same number, expiry and cost", async () => {
    const tenant = await registerAndOnboard(app, "BatchTransfer");
    const wh2 = await tenant.agent
      .post("/api/v1/warehouses")
      .send({ branchId: tenant.branchId, name: "Second store", code: "WH2" });
    expect(wh2.status).toBe(201);
    const id = await product(tenant, { name: "Yogurt", sku: "YOG", trackingMethod: "BATCH" });
    await receive(tenant, id, 6, 2.5, { batches: [{ batchNumber: "Y1", expiryDate: "2030-06-01", quantity: 6 }] });

    const dispatch = await tenant.agent.post("/api/v1/inventory/transfers").send({
      fromWarehouseId: tenant.warehouseId,
      toWarehouseId: wh2.body.data.id,
      items: [{ productId: id, quantity: 4 }],
    });
    expect(dispatch.status, JSON.stringify(dispatch.body)).toBe(201);
    const receipt = await tenant.agent.post(`/api/v1/inventory/transfers/${dispatch.body.data.id}/receive`).send({});
    expect(receipt.status, JSON.stringify(receipt.body)).toBe(200);

    const arrived = await prisma.batch.findFirstOrThrow({
      where: { businessId: tenant.businessId, productId: id, warehouseId: wh2.body.data.id },
    });
    expect(arrived.batchNumber).toBe("Y1");
    expect(arrived.quantity.toFixed(3)).toBe("4.000");
    expect(arrived.expiryDate?.toISOString().slice(0, 10)).toBe("2030-06-01");
    const inbound = await prisma.stockMovement.findFirstOrThrow({
      where: { businessId: tenant.businessId, type: "TRANSFER_IN" },
    });
    expect(inbound.unitCost?.toFixed(4)).toBe("2.5000");
  });
});

describe("serial numbers", () => {
  it("every unit is named, sold once, gets its warranty, and can come back", async () => {
    const tenant = await registerAndOnboard(app, "Serials");
    const id = await product(tenant, { name: "Phone", sku: "PH", trackingMethod: "SERIAL", warrantyMonths: 12 });

    expect((await receive(tenant, id, 2, 100, { serials: ["A1"] })).status).toBe(400);
    expect((await receive(tenant, id, 3, 100, { serials: ["A1", "A2", "A3"] })).status).toBe(201);
    expect((await receive(tenant, id, 1, 100, { serials: ["A1"] })).status).toBe(409);

    expect((await sell(tenant, [{ productId: id, quantity: 1 }])).status).toBe(400);
    const sale = await sell(tenant, [{ productId: id, quantity: 1, serials: ["A2"] }]);
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect((await sell(tenant, [{ productId: id, quantity: 1, serials: ["A2"] }])).status).toBe(409);

    const sold = await prisma.serialNumber.findFirstOrThrow({
      where: { businessId: tenant.businessId, serialNumber: "A2" },
    });
    expect(sold.status).toBe("SOLD");
    expect(sold.warrantyExpiresAt).toBeTruthy();

    const saleItem = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.body.data.id } });
    const wrong = await tenant.agent
      .post(`/api/v1/sales/${sale.body.data.id}/return`)
      .send({ items: [{ saleItemId: saleItem.id, quantity: 1, serials: ["A3"] }] });
    expect(wrong.status).toBe(409);
    const back = await tenant.agent
      .post(`/api/v1/sales/${sale.body.data.id}/return`)
      .send({ items: [{ saleItemId: saleItem.id, quantity: 1, serials: ["A2"] }] });
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    const returned = await prisma.serialNumber.findFirstOrThrow({ where: { id: sold.id } });
    expect(returned.status).toBe("IN_STOCK");
    expect(await level(tenant, id)).toBe("3.000");
  });

  it("tracking cannot be switched while the product has stock", async () => {
    const tenant = await registerAndOnboard(app, "TrackSwitch");
    const id = await product(tenant, { name: "Cable", sku: "CAB" });
    await receive(tenant, id, 2, 1);
    const res = await tenant.agent.patch(`/api/v1/products/${id}`).send({ trackingMethod: "SERIAL" });
    expect(res.status).toBe(409);
  });
});

describe("supplier receipts and returns", () => {
  it("receipts open batches and serials; returns go back from the same batch and only with received serials", async () => {
    const tenant = await registerAndOnboard(app, "SupplierTrack");
    const supplier = await tenant.agent.post("/api/v1/suppliers").send({ name: "Acme Supply" });
    expect(supplier.status).toBe(201);
    const milk = await product(tenant, { name: "Milk", sku: "M", trackingMethod: "BATCH" });
    const phone = await product(tenant, { name: "Phone", sku: "P", trackingMethod: "SERIAL" });
    // Stock of the same milk from an earlier delivery, in another batch.
    await receive(tenant, milk, 4, 1, { batches: [{ batchNumber: "EARLY", expiryDate: "2029-01-01", quantity: 4 }] });

    const purchase = await tenant.agent.post("/api/v1/purchases").send({
      supplierId: supplier.body.data.id,
      warehouseId: tenant.warehouseId,
      items: [
        {
          productId: milk,
          quantity: 10,
          unitCost: 1.5,
          batches: [{ batchNumber: "P-10", expiryDate: "2031-01-01", quantity: 10 }],
        },
        { productId: phone, quantity: 2, unitCost: 90, serials: ["X1", "X2"] },
      ],
    });
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(201);
    const items = await prisma.purchaseItem.findMany({ where: { purchaseId: purchase.body.data.id } });
    const milkItem = items.find((item) => item.productId === milk)!;
    const phoneItem = items.find((item) => item.productId === phone)!;

    const badSerial = await tenant.agent
      .post(`/api/v1/purchases/${purchase.body.data.id}/returns`)
      .send({ items: [{ purchaseItemId: phoneItem.id, quantity: 1, serials: ["NOT-OURS"] }] });
    expect(badSerial.status).toBe(409);

    const ret = await tenant.agent.post(`/api/v1/purchases/${purchase.body.data.id}/returns`).send({
      items: [
        { purchaseItemId: milkItem.id, quantity: 3 },
        { purchaseItemId: phoneItem.id, quantity: 1, serials: ["X1"] },
      ],
    });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    const batches = await prisma.batch.findMany({ where: { businessId: tenant.businessId, productId: milk } });
    expect(Object.fromEntries(batches.map((b) => [b.batchNumber, b.quantity.toFixed(3)]))).toEqual({
      EARLY: "4.000",
      "P-10": "7.000",
    });
    const x1 = await prisma.serialNumber.findFirstOrThrow({
      where: { businessId: tenant.businessId, serialNumber: "X1" },
    });
    expect(x1.status).toBe("RETURNED");
  });
});

describe("bundles", () => {
  it("selling a bundle issues its parts, costs them, and a return brings them back", async () => {
    const tenant = await registerAndOnboard(app, "Bundle");
    const soap = await product(tenant, { name: "Soap", sku: "SOAP" });
    const towel = await product(tenant, { name: "Towel", sku: "TOWEL" });
    await receive(tenant, soap, 10, 1);
    await receive(tenant, towel, 10, 3);
    const kit = await product(tenant, { name: "Bath kit", sku: "KIT", isBundle: true, trackStock: false });
    await prisma.productBundleItem.createMany({
      data: [
        { businessId: tenant.businessId, bundleProductId: kit, componentProductId: soap, quantity: 2 },
        { businessId: tenant.businessId, bundleProductId: kit, componentProductId: towel, quantity: 1 },
      ],
    });

    const sale = await sell(tenant, [{ productId: kit, quantity: 3 }]);
    expect(sale.status, JSON.stringify(sale.body)).toBe(201);
    expect(await level(tenant, soap)).toBe("4.000");
    expect(await level(tenant, towel)).toBe("7.000");
    const item = await prisma.saleItem.findFirstOrThrow({ where: { saleId: sale.body.data.id } });
    expect(item.costPriceSnapshot?.toFixed(4)).toBe("5.0000"); // 2 x 1 + 1 x 3

    const ret = await tenant.agent
      .post(`/api/v1/sales/${sale.body.data.id}/return`)
      .send({ items: [{ saleItemId: item.id, quantity: 1 }] });
    expect(ret.status, JSON.stringify(ret.body)).toBe(201);
    expect(await level(tenant, soap)).toBe("6.000");
    expect(await level(tenant, towel)).toBe("8.000");
  });

  it("a bundle holds no stock itself", async () => {
    const tenant = await registerAndOnboard(app, "BundleStock");
    const kit = await product(tenant, { name: "Kit", sku: "KIT2", isBundle: true, trackStock: false });
    expect((await receive(tenant, kit, 1, 1)).status).toBe(409);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
