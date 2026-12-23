import { afterAll, describe, expect, it } from "vitest";
import { executeActions } from "../automation/execute-actions.js";
import { runDebtScan } from "../jobs/debt-scan.job.js";
import { prisma } from "../lib/prisma.js";
import {
  createLowStockRule,
  createStockLevel,
  createTestProduct,
  createTestTenant,
  uniqueSuffix,
} from "./test-helpers.js";

async function lowStockTenant(label: string) {
  const tenant = await createTestTenant(label);
  const product = await createTestProduct(tenant.businessId, { lowStockThreshold: 10 });
  await createStockLevel(tenant.businessId, tenant.warehouseId, product.id, 1);
  await createLowStockRule(tenant.businessId);
  return tenant;
}

/** Execution ids handed to the queue for one tenant during a scan. */
async function scanFor(businessId: string) {
  const enqueued: string[] = [];
  await runDebtScan(async (id) => void enqueued.push(id));
  const own = await prisma.automationExecution.findMany({ where: { businessId }, select: { id: true } });
  const ids = new Set(own.map((row) => row.id));
  return enqueued.filter((id) => ids.has(id));
}

describe("debt scan delivery", () => {
  it("re-queues an execution that was recorded but never picked up, and stops once it ran", async () => {
    const { businessId } = await lowStockTenant("Requeue");
    const [first] = await scanFor(businessId);
    expect(first).toBeTruthy();
    expect(await scanFor(businessId)).toEqual([first]);
    expect((await executeActions(first!)).status).toBe("SUCCESS");
    expect(await scanFor(businessId)).toEqual([]);
  });

  it("sends nothing on behalf of a suspended business", async () => {
    const { businessId } = await lowStockTenant("Suspended");
    await prisma.business.update({ where: { id: businessId }, data: { status: "SUSPENDED" } });
    expect(await scanFor(businessId)).toEqual([]);
  });

  it("states the due date on the business calendar, and skips a debt settled before the send", async () => {
    const { businessId, branchId, warehouseId } = await createTestTenant("DueDate");
    const suffix = uniqueSuffix();
    const customer = await prisma.customer.create({
      data: { businessId, fullName: "Debtor", phone: `+252${suffix}`.slice(0, 20) },
    });
    const rule = await prisma.automationRule.create({
      data: {
        businessId,
        name: `Overdue ${suffix}`,
        triggers: { create: { businessId, type: "INVOICE_OVERDUE" } },
        actions: { create: { businessId, type: "SEND_SMS", order: 0 } },
      },
      include: { triggers: true },
    });
    const makeExecution = async (n: number) => {
      const sale = await prisma.sale.create({
        data: {
          businessId,
          branchId,
          warehouseId,
          customerId: customer.id,
          saleNumber: `S-${suffix}-${n}`,
          type: "CREDIT",
          subtotal: 10,
          totalAmount: 10,
        },
      });
      // Midnight of 10 March in Mogadishu; still 9 March in UTC.
      const dueDate = new Date("2026-03-09T21:00:00.000Z");
      const invoice = await prisma.invoice.create({
        data: {
          businessId,
          saleId: sale.id,
          customerId: customer.id,
          invoiceNumber: `INV-${suffix}-${n}`,
          subtotal: 10,
          totalAmount: 10,
          amountDue: 10,
          dueDate,
        },
      });
      const debt = await prisma.customerDebt.create({
        data: {
          businessId,
          customerId: customer.id,
          invoiceId: invoice.id,
          principalAmount: 10,
          outstandingAmount: 10,
          dueDate,
        },
      });
      const execution = await prisma.automationExecution.create({
        data: {
          businessId,
          ruleId: rule.id,
          triggerId: rule.triggers[0]!.id,
          debtId: debt.id,
          idempotencyKey: `${suffix}-${n}`,
        },
      });
      return { debt, execution };
    };

    const open = await makeExecution(1);
    await executeActions(open.execution.id);
    const notification = await prisma.notification.findFirstOrThrow({ where: { executionId: open.execution.id } });
    expect(notification.body).toContain("2026-03-10");

    const settled = await makeExecution(2);
    await prisma.customerDebt.update({
      where: { id: settled.debt.id },
      data: { outstandingAmount: 0, status: "PAID" },
    });
    expect((await executeActions(settled.execution.id)).status).toBe("SKIPPED");
    expect(await prisma.notification.count({ where: { executionId: settled.execution.id } })).toBe(0);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
