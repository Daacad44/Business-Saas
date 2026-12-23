import { afterAll, describe, expect, it } from "vitest";
import { runNightlyReconciliation, runReservationExpiry } from "../jobs/inventory-maintenance.job.js";
import { prisma } from "../lib/prisma.js";
import { createStockLevel, createTestProduct, createTestTenant } from "./test-helpers.js";

describe("inventory maintenance jobs", () => {
  it("records a MISMATCH run for a balance that no movement explains", async () => {
    const tenant = await createTestTenant("NightlyReconcile");
    const product = await createTestProduct(tenant.businessId, {});
    // A balance written straight to the table, with no ledger movement behind it.
    await createStockLevel(tenant.businessId, tenant.warehouseId, product.id, 5);

    await runNightlyReconciliation();

    const run = await prisma.inventoryReconciliationRun.findFirstOrThrow({
      where: { businessId: tenant.businessId },
      orderBy: { createdAt: "desc" },
    });
    expect(run.status).toBe("MISMATCH");
    expect(run.issueCount).toBeGreaterThan(0);
  });

  it("expires a reservation once and returns its quantity", async () => {
    const tenant = await createTestTenant("ReservationExpiry");
    const product = await createTestProduct(tenant.businessId, {});
    const level = await createStockLevel(tenant.businessId, tenant.warehouseId, product.id, 5);
    await prisma.stockLevel.update({ where: { id: level.id }, data: { reservedQuantity: 2 } });
    const reservation = await prisma.inventoryReservation.create({
      data: {
        businessId: tenant.businessId,
        warehouseId: tenant.warehouseId,
        productId: product.id,
        quantity: 2,
        expiresAt: new Date(Date.now() - 1000),
      },
    });

    await runReservationExpiry();
    await runReservationExpiry();

    expect((await prisma.inventoryReservation.findUniqueOrThrow({ where: { id: reservation.id } })).status).toBe(
      "EXPIRED",
    );
    expect((await prisma.stockLevel.findUniqueOrThrow({ where: { id: level.id } })).reservedQuantity.toFixed(3)).toBe(
      "0.000",
    );
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
