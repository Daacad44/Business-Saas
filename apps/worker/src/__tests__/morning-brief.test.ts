import { localDate, localHour, renderMorningBrief, morningBriefFigures } from "@daljir/database";
import { describe, expect, it } from "vitest";
import { runMorningBriefs } from "../jobs/morning-brief.job.js";
import { prisma } from "../lib/prisma.js";
import { createStockLevel, createTestProduct, createTestTenant, uniqueSuffix } from "./test-helpers.js";

/** A person in a business who asked for the brief, by email (no provider here: it is recorded, not sent). */
async function subscriber(label: string, timezone: string, permission = "reports.read") {
  const tenant = await createTestTenant(label);
  await prisma.business.update({ where: { id: tenant.businessId }, data: { timezone, locale: "so" } });
  const suffix = uniqueSuffix();
  const user = await prisma.user.create({
    data: { email: `brief-${suffix}@daljir.test`, fullName: "Abdi Botan", passwordHash: "x", status: "ACTIVE" },
  });
  const role = await prisma.role.create({
    data: { businessId: tenant.businessId, name: "Owner", slug: `owner-${suffix}` },
  });
  const key = await prisma.permission.findUniqueOrThrow({ where: { key: permission } });
  await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: key.id } });
  await prisma.membership.create({
    data: {
      businessId: tenant.businessId,
      userId: user.id,
      roleId: role.id,
      morningBrief: true,
      morningBriefChannel: "EMAIL",
    },
  });
  return { ...tenant, userId: user.id };
}

/** An instant when it is `hour` o'clock in Mogadishu (UTC+3). */
const mogadishuAt = (hour: number) => new Date(Date.UTC(2027, 0, 10, hour - 3, 5));

describe("morning brief", () => {
  it("knows the business's local date and hour", () => {
    const at = new Date("2027-01-09T22:30:00Z");
    expect(localDate("Africa/Mogadishu", at)).toBe("2027-01-10");
    expect(localHour("Africa/Mogadishu", at)).toBe(1);
  });

  it("sends once per person per day, from 07:00 business time, and not to people without reports", async () => {
    const owner = await subscriber("BriefOne", "Africa/Mogadishu");
    const clerk = await subscriber("BriefClerk", "Africa/Mogadishu", "sales.create");

    await runMorningBriefs(mogadishuAt(6));
    expect(await prisma.morningBrief.count({ where: { businessId: owner.businessId } })).toBe(0);

    await runMorningBriefs(mogadishuAt(7));
    await runMorningBriefs(mogadishuAt(9));
    const briefs = await prisma.morningBrief.findMany({ where: { businessId: owner.businessId } });
    expect(briefs).toHaveLength(1);
    expect(briefs[0]!.briefDate.toISOString().slice(0, 10)).toBe("2027-01-10");
    expect(briefs[0]!.content).toMatch(/^Subax wanaagsan Abdi/);
    expect(await prisma.morningBrief.count({ where: { businessId: clerk.businessId } })).toBe(0);
  });

  it("reports yesterday's sales, low stock and debts in the business's day", async () => {
    const tenant = await createTestTenant("BriefFigures");
    const product = await createTestProduct(tenant.businessId, { lowStockThreshold: 10 });
    await createStockLevel(tenant.businessId, tenant.warehouseId, product.id, 3);
    // 23:30 on 9 Jan in Mogadishu is 20:30 UTC: it belongs to the 9th, not the 10th.
    const sale = await prisma.sale.create({
      data: {
        businessId: tenant.businessId,
        branchId: tenant.branchId,
        warehouseId: tenant.warehouseId,
        saleNumber: `S-${uniqueSuffix()}`,
        subtotal: 40,
        totalAmount: 40,
        soldAt: new Date("2027-01-09T20:30:00Z"),
      },
    });
    await prisma.saleItem.create({
      data: {
        businessId: tenant.businessId,
        saleId: sale.id,
        productId: product.id,
        quantity: 4,
        unitPrice: 10,
        totalAmount: 40,
        costPriceSnapshot: 6,
      },
    });
    const figures = await morningBriefFigures(prisma, tenant.businessId, "2027-01-10");
    expect(figures.day).toBe("2027-01-09");
    expect(figures.sales).toEqual({ count: 1, total: "40.00", grossProfit: "16.00" });
    expect(figures.topProduct?.name).toBe(product.name);
    expect(figures.lowStock.count).toBe(1);

    const text = renderMorningBrief(figures, {
      locale: "en",
      recipientName: "Hodan Ali",
      link: "https://daljirone.test/dashboard",
    });
    expect(text).toContain("Good morning Hodan");
    expect(text).toContain("sales $40.00 (1 sales)");
    expect(text).toContain("1 product(s) running low");
  });
});
