import { createSalesReturnSchema } from "@daljir/validation";
import type { DebtStatus, InvoiceStatus, Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { conflict, notFound } from "../../lib/errors.js";
import { lockInvoice } from "../../lib/locks.js";
import { prisma } from "../../lib/prisma.js";
import { sendData } from "../../lib/response.js";
import { recalculateCustomerBalance } from "../customers/credit.service.js";
import { reversalTracking } from "../inventory/reversal.js";
import { applyStockMovement, lockStockLines } from "../inventory/stock.service.js";
import { lockOpenSession } from "../pos/index.js";
import { BUNDLE_SALE_REFERENCE } from "./sales.service.js";
import { assertTenant, clampDecimal, toDecimal, ZERO } from "./helpers.js";
import { nextSequenceNumber } from "./numbering.js";
import { serializeDebt, serializeInvoice, serializePayment, serializeSalesReturn } from "./serialize.js";
import { emitEvent } from "@daljir/database";

export async function createSalesReturn(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const input = createSalesReturnSchema.parse(req.body);
  const saleId = req.params.id as string;

  const result = await prisma.$transaction(async (tx) => {
    const sale = await tx.sale.findFirst({ where: { id: saleId, businessId: tenant.businessId } });
    if (!sale) {
      throw notFound("Sale not found");
    }
    // A refund at the till comes out of an open cash drawer.
    const session = input.sessionId
      ? await lockOpenSession(tx, {
          businessId: tenant.businessId,
          sessionId: input.sessionId,
          userId: auth.userId,
          canManage: tenant.permissions.includes("pos.manage"),
        })
      : null;

    const invoiceRef = await tx.invoice.findFirst({
      where: { businessId: tenant.businessId, saleId: sale.id },
      select: { id: true },
    });
    // Serializes returns against each other AND against payments on this sale.
    // It must come before "how much was already returned?" is read.
    if (invoiceRef) {
      await lockInvoice(tx, invoiceRef.id);
    }
    const invoice = invoiceRef ? await tx.invoice.findUniqueOrThrow({ where: { id: invoiceRef.id } }) : null;

    const saleItems = await tx.saleItem.findMany({
      where: { businessId: tenant.businessId, saleId: sale.id },
      orderBy: { id: "asc" },
    });
    const priorReturns = await tx.salesReturnItem.groupBy({
      by: ["saleItemId"],
      where: { businessId: tenant.businessId, return: { saleId: sale.id, status: { not: "CANCELLED" } } },
      _sum: { quantity: true, totalAmount: true },
    });
    const priorByItem = new Map(priorReturns.map((row) => [row.saleItemId, row._sum]));

    // The same line may be listed twice; add it up before checking the limit.
    const requestedByItem = new Map<string, Prisma.Decimal>();
    const serialsByItem = new Map<string, string[]>();
    for (const item of input.items) {
      if (item.serials?.length) {
        serialsByItem.set(item.saleItemId, [...(serialsByItem.get(item.saleItemId) ?? []), ...item.serials]);
      }
      requestedByItem.set(
        item.saleItemId,
        (requestedByItem.get(item.saleItemId) ?? ZERO).plus(toDecimal(item.quantity)),
      );
    }
    for (const saleItemId of requestedByItem.keys()) {
      if (!saleItems.some((item) => item.id === saleItemId)) {
        throw notFound("Sale item not found on this sale");
      }
    }

    /*
     * REFUND = what the customer actually paid for the returned units, not the
     * list price: the line total (already net of the line discount, plus tax)
     * less this line's share of the order-level discount.
     *
     * Refunds are cumulative (refund for everything returned so far, minus what
     * was already refunded), so returning 3 units one at a time gives exactly
     * the same money back as returning all 3 together.
     */
    const lineDiscounts = saleItems.reduce((sum, item) => sum.plus(item.discountAmount), ZERO);
    const orderDiscount = clampDecimal(toDecimal(sale.discountAmount).minus(lineDiscounts), ZERO, sale.discountAmount);
    const taxableTotal = saleItems.reduce((sum, item) => sum.plus(item.totalAmount).minus(item.taxAmount), ZERO);

    let refundable = toDecimal(invoice?.totalAmount ?? sale.totalAmount);
    let everythingReturned = true;
    const lines = [];
    for (const saleItem of saleItems) {
      const prior = priorByItem.get(saleItem.id);
      const previouslyReturned = toDecimal(prior?.quantity ?? 0);
      const requestedQuantity = requestedByItem.get(saleItem.id) ?? ZERO;
      const soldQuantity = toDecimal(saleItem.quantity);
      const returnedAfter = previouslyReturned.plus(requestedQuantity);

      if (returnedAfter.lessThan(soldQuantity)) {
        everythingReturned = false;
      }
      if (requestedQuantity.isZero()) continue;
      if (returnedAfter.greaterThan(soldQuantity)) {
        throw conflict(
          `Return quantity exceeds remaining returnable quantity for sale item ${saleItem.id} (sold ${soldQuantity.toFixed(3)}, already returned ${previouslyReturned.toFixed(3)})`,
        );
      }

      const taxable = toDecimal(saleItem.totalAmount).minus(saleItem.taxAmount);
      const discountShare = taxableTotal.isZero() ? ZERO : orderDiscount.times(taxable).dividedBy(taxableTotal);
      const paidForLine = toDecimal(saleItem.totalAmount).minus(discountShare);
      const refund = clampDecimal(
        paidForLine
          .times(returnedAfter)
          .dividedBy(soldQuantity)
          .toDecimalPlaces(2)
          .minus(toDecimal(prior?.totalAmount ?? 0)),
        ZERO,
        refundable,
      );
      refundable = refundable.minus(refund);

      lines.push({
        saleItemId: saleItem.id,
        saleMovementId: saleItem.movementId,
        soldQuantity,
        productId: saleItem.productId,
        variantId: saleItem.variantId,
        movesStock: saleItem.movementId !== null,
        unitCost: saleItem.costPriceSnapshot,
        quantity: requestedQuantity,
        unitPrice: toDecimal(saleItem.unitPrice),
        totalAmount: refund,
      });
    }

    // Nothing left with the customer: hand back any cent lost to rounding as well.
    const lastLine = lines.at(-1);
    if (everythingReturned && lastLine) {
      lastLine.totalAmount = lastLine.totalAmount.plus(refundable);
    }

    const totalAmount = lines.reduce((sum, line) => sum.plus(line.totalAmount), ZERO);

    const returnNumber = await nextSequenceNumber(tx, {
      businessId: tenant.businessId,
      kind: "return",
      prefix: "RET",
    });

    const salesReturn = await tx.salesReturn.create({
      data: {
        businessId: tenant.businessId,
        saleId: sale.id,
        customerId: sale.customerId,
        returnNumber,
        reason: input.reason,
        status: "COMPLETED",
        totalAmount,
        processedById: auth.userId,
        sessionId: session?.id ?? null,
      },
    });

    // Bundle lines have no movement of their own: their parts were issued
    // with movements that point at the sale item.
    const bundleParts = new Map(
      await Promise.all(
        lines
          .filter((line) => !line.movesStock)
          .map(async (line) => {
            const parts = await tx.stockMovement.findMany({
              where: {
                businessId: tenant.businessId,
                referenceType: BUNDLE_SALE_REFERENCE,
                referenceId: line.saleItemId,
              },
              orderBy: { createdAt: "asc" },
            });
            return [line.saleItemId, parts] as const;
          }),
      ),
    );
    const products = new Map(
      (
        await tx.product.findMany({
          where: {
            businessId: tenant.businessId,
            id: {
              in: [
                ...lines.map((line) => line.productId),
                ...[...bundleParts.values()].flat().map((part) => part.productId),
              ],
            },
          },
          select: { id: true, name: true, trackingMethod: true },
        })
      ).map((product) => [product.id, product]),
    );

    await lockStockLines(tx, [
      ...lines
        .filter((line) => line.movesStock)
        .map((line) => ({
          businessId: tenant.businessId,
          warehouseId: sale.warehouseId,
          productId: line.productId,
          variantId: line.variantId,
        })),
      ...[...bundleParts.values()].flat().map((part) => ({
        businessId: tenant.businessId,
        warehouseId: part.warehouseId,
        productId: part.productId,
        variantId: part.variantId,
      })),
    ]);

    const createdItems = [];
    for (const line of lines) {
      const product = products.get(line.productId)!;
      const priorItems = await tx.salesReturnItem.findMany({
        where: { businessId: tenant.businessId, saleItemId: line.saleItemId, return: { status: { not: "CANCELLED" } } },
        select: { id: true, movementId: true },
      });

      // A line sold without a stock movement comes back without one.
      const movement = !line.movesStock
        ? null
        : await applyStockMovement(tx, {
            businessId: tenant.businessId,
            warehouseId: sale.warehouseId,
            productId: line.productId,
            variantId: line.variantId,
            type: "RETURN_IN",
            quantity: line.quantity,
            unitCost: line.unitCost,
            tracking: await reversalTracking(tx, {
              trackingMethod: product.trackingMethod,
              productName: product.name,
              originalMovementIds: [line.saleMovementId!],
              priorReversalMovementIds: priorItems.flatMap((item) => (item.movementId ? [item.movementId] : [])),
              quantity: line.quantity,
              serials: serialsByItem.get(line.saleItemId),
            }),
            referenceType: "SALES_RETURN",
            referenceId: salesReturn.id,
            createdById: auth.userId,
          });
      if (!line.movesStock && serialsByItem.has(line.saleItemId)) {
        throw conflict("Serial numbers were given for a line that did not move stock");
      }

      const item = await tx.salesReturnItem.create({
        data: {
          businessId: tenant.businessId,
          returnId: salesReturn.id,
          saleItemId: line.saleItemId,
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          totalAmount: line.totalAmount,
          movementId: movement?.id ?? null,
        },
      });
      createdItems.push(item);

      // Bundle: bring back the same share of every part, at the cost it left with.
      for (const part of bundleParts.get(line.saleItemId) ?? []) {
        const partProduct = products.get(part.productId)!;
        const partQuantity = part.quantity.abs().times(line.quantity).dividedBy(line.soldQuantity).toDecimalPlaces(3);
        if (partQuantity.lte(0)) continue;
        const priorPartMovements = await tx.stockMovement.findMany({
          where: {
            businessId: tenant.businessId,
            referenceType: BUNDLE_RETURN_REFERENCE,
            referenceId: { in: priorItems.map((prior) => prior.id) },
            productId: part.productId,
            variantId: part.variantId,
          },
          select: { id: true },
        });
        await applyStockMovement(tx, {
          businessId: tenant.businessId,
          warehouseId: part.warehouseId,
          productId: part.productId,
          variantId: part.variantId,
          type: "RETURN_IN",
          quantity: partQuantity,
          unitCost: part.unitCost,
          tracking: await reversalTracking(tx, {
            trackingMethod: partProduct.trackingMethod,
            productName: partProduct.name,
            originalMovementIds: [part.id],
            priorReversalMovementIds: priorPartMovements.map((prior) => prior.id),
            quantity: partQuantity,
          }),
          referenceType: BUNDLE_RETURN_REFERENCE,
          referenceId: item.id,
          createdById: auth.userId,
        });
      }
    }

    let updatedInvoice = invoice;
    let updatedDebt = null;
    let customerBalance: string | null = null;
    let refund = null;

    if (invoice) {
      const newInvoiceTotal = toDecimal(invoice.totalAmount).minus(totalAmount);
      const clampedTotal = newInvoiceTotal.lessThan(0) ? ZERO : newInvoiceTotal;
      const currentPaid = toDecimal(invoice.amountPaid);
      const newAmountPaid = currentPaid.greaterThan(clampedTotal) ? clampedTotal : currentPaid;
      const newAmountDue = clampedTotal.minus(newAmountPaid);
      const invoiceStatus: InvoiceStatus = newAmountDue.lessThanOrEqualTo(0)
        ? "PAID"
        : newAmountPaid.greaterThan(0)
          ? "PARTIALLY_PAID"
          : invoice.status === "PAID"
            ? "ISSUED"
            : invoice.status;

      updatedInvoice = await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          totalAmount: clampedTotal,
          amountPaid: newAmountPaid,
          amountDue: newAmountDue.lessThanOrEqualTo(0) ? ZERO : newAmountDue,
          status: invoiceStatus,
        },
      });

      // Money the customer paid for goods they brought back is handed back,
      // and recorded, so the drawer and the reports know where it went.
      const refundAmount = currentPaid.minus(newAmountPaid);
      if (refundAmount.greaterThan(0)) {
        refund = await tx.payment.create({
          data: {
            businessId: tenant.businessId,
            invoiceId: invoice.id,
            customerId: invoice.customerId,
            method: input.refundMethod ?? "CASH",
            kind: "REFUND",
            amount: refundAmount,
            status: "COMPLETED",
            sessionId: session?.id ?? null,
            salesReturnId: salesReturn.id,
            receivedById: auth.userId,
            notes: `Refund for ${returnNumber}`,
          },
        });
      }

      const debt = await tx.customerDebt.findFirst({
        where: { businessId: tenant.businessId, invoiceId: invoice.id },
      });
      if (debt) {
        const debtOutstanding = toDecimal(debt.principalAmount).minus(totalAmount).minus(toDecimal(debt.amountPaid));
        const newPrincipal = toDecimal(debt.principalAmount).minus(totalAmount);
        const clampedPrincipal = newPrincipal.lessThan(0) ? ZERO : newPrincipal;
        const clampedOutstanding = debtOutstanding.lessThan(0) ? ZERO : debtOutstanding;
        const debtStatus: DebtStatus = clampedOutstanding.lessThanOrEqualTo(0) ? "PAID" : debt.status;

        updatedDebt = await tx.customerDebt.update({
          where: { id: debt.id },
          data: {
            principalAmount: clampedPrincipal,
            outstandingAmount: clampedOutstanding,
            status: debtStatus,
          },
        });
      }

      if (invoice.customerId) {
        const balance = await recalculateCustomerBalance(tx, {
          businessId: tenant.businessId,
          customerId: invoice.customerId,
        });
        customerBalance = balance.currentBalance;
      }
    }

    await writeAudit(
      {
        businessId: tenant.businessId,
        userId: auth.userId,
        action: "sale.return_created",
        entityType: "SalesReturn",
        entityId: salesReturn.id,
        metadata: { saleId: sale.id, returnNumber, totalAmount: totalAmount.toFixed(2) },
        ipAddress: clientIp(req.ip),
      },
      tx,
    );

    await emitEvent(tx, tenant.businessId, "sale.returned", {
      returnId: salesReturn.id,
      returnNumber,
      saleId: sale.id,
      customerId: sale.customerId ?? null,
      totalAmount: totalAmount.toFixed(2),
      refundAmount: refund ? refund.amount.toFixed(2) : "0.00",
    });

    return { salesReturn, items: createdItems, invoice: updatedInvoice, debt: updatedDebt, customerBalance, refund };
  });

  return sendData(
    res,
    {
      ...serializeSalesReturn({ ...result.salesReturn, items: result.items }),
      invoice: result.invoice ? serializeInvoice(result.invoice) : null,
      debt: result.debt ? serializeDebt(result.debt) : null,
      refund: result.refund ? serializePayment(result.refund) : null,
      customerBalance: result.customerBalance,
    },
    201,
  );
}

/** `referenceType` of part movements returned with a bundle line; `referenceId` is the return item. */
export const BUNDLE_RETURN_REFERENCE = "SALES_RETURN_BUNDLE_ITEM";
