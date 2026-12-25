import { describe, expect, it } from "vitest";
import { runLedgerPosting } from "../jobs/ledger-posting.job.js";
import { prisma } from "../lib/prisma.js";
import { createTestProduct, createTestTenant } from "./test-helpers.js";

describe("ledger posting job", () => {
  it("posts a stock opening once, balanced, however often it runs", async () => {
    const tenant = await createTestTenant("LedgerJob");
    const product = await createTestProduct(tenant.businessId, {});
    await prisma.stockMovement.create({
      data: {
        businessId: tenant.businessId,
        warehouseId: tenant.warehouseId,
        productId: product.id,
        type: "OPENING_BALANCE",
        quantity: 4,
        unitCost: 2.5,
        referenceType: "OPENING_BALANCE",
        referenceId: product.id,
      },
    });

    // Only this tenant: the shared test database holds many businesses.
    await runLedgerPosting({ businessIds: [tenant.businessId] });
    await runLedgerPosting({ businessIds: [tenant.businessId] });

    const entries = await prisma.journalEntry.findMany({
      where: { businessId: tenant.businessId, source: "STOCK_MOVEMENT" },
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.status).toBe("POSTED");
    expect(entries[0]!.totalDebit.toFixed(2)).toBe("10.00");
    expect(entries[0]!.totalCredit.toFixed(2)).toBe("10.00");
  });
});
