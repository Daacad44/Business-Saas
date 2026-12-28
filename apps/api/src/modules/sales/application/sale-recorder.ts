import { Prisma, type PaymentMethod, type SaleChannel, type SaleType } from "@prisma/client";
import type { ReceiptSnapshot } from "@daljir/types";
import { writeAudit } from "../../../lib/audit.js";
import { AppError, conflict, notFound } from "../../../lib/errors.js";
import { checkCreditEligibility, recalculateCustomerBalance } from "../../customers/credit.service.js";
import {
  applyStockMovement,
  assertSufficientStock,
  lockStockLines,
  type TrackingInput,
} from "../../inventory/stock.service.js";
import {
  priceCart,
  priceLine,
  settleTenders,
  TenderError,
  type SettledPayment,
  withinDiscountLimit,
  type Tender,
} from "../domain/pricing.js";
import { toDecimal, ZERO } from "../helpers.js";
import { nextSequenceNumber } from "../numbering.js";
import { money } from "../serialize.js";
import { assertBranchAccess } from "../../../lib/access-scope.js";
import { emitEvent } from "@daljir/database";
import { checkForeignCash, secondCurrency } from "../../currency/application/currency-service.js";
import { askFor, changeIn } from "../../currency/domain/currency.js";

/**
 * The one place a sale is written: back office, POS checkout, offline sync
 * and sales-order fulfilment all come through here, so stock and money
 * effects are the same whichever screen sold the goods.
 *
 * PRICES come from the tenant's catalogue inside the transaction. A caller
 * may pass `overrideUnitPrice` only for prices the server itself vouches for
 * (a confirmed quotation, or an offline price a manager accepted).
 *
 * LOCK ORDER (deadlock-free): sequence numbers (sale, invoice, receipt), then
 * `beforeStock` (e.g. consuming an order's reservations), then stock lines,
 * then the customer (credit check).
 */

export type SaleActor = {
  businessId: string;
  userId: string;
  ipAddress: string | null;
  /** `pos.discount_override`: may exceed the business's discount limit. */
  canOverrideDiscount: boolean;
};

export type RecordSaleLine = {
  productId: string;
  variantId?: string | null;
  quantity: number | Prisma.Decimal;
  discountAmount?: number | Prisma.Decimal;
  discountPercent?: number | Prisma.Decimal;
  batches?: TrackingInput["batches"];
  serials?: TrackingInput["serials"];
  /** The price the till showed; checked when `priceCheck` is "enforce". */
  expectedUnitPrice?: number | Prisma.Decimal;
  /** A price the server vouches for (quoted or manager-accepted). Skips the catalogue price. */
  overrideUnitPrice?: Prisma.Decimal;
};

export type Settle =
  /** Before Phase 4: CASH is paid in full in cash, CREDIT goes on account. */
  | { mode: "legacy"; type: SaleType }
  /** POS and orders: whatever was handed over; anything short goes on account. */
  | { mode: "tenders"; tenders: Tender[] };

export type RecordSaleInput = {
  channel: SaleChannel;
  branchId: string;
  warehouseId: string;
  customerId?: string | null;
  items: RecordSaleLine[];
  discountAmount?: number | Prisma.Decimal;
  discountPercent?: number | Prisma.Decimal;
  notes?: string | null;
  dueDate?: Date | null;
  settle: Settle;
  /** "enforce": refuse the sale if a line's expectedUnitPrice is not today's price. */
  priceCheck: "ignore" | "enforce";
  sessionId?: string | null;
  terminalId?: string | null;
  salesOrderId?: string | null;
  clientTransactionId?: string | null;
  /** Offline sales keep the time they happened. */
  soldAt?: Date;
  /** Issue a receipt (POS). */
  withReceipt?: boolean;
  offline?: boolean;
  /** Runs after numbering and before any stock line is locked. */
  beforeStock?: (tx: Prisma.TransactionClient, saleId: string) => Promise<void>;
};

type BundleComponent = {
  productId: string;
  variantId: string | null;
  trackStock: boolean;
  perBundle: Prisma.Decimal;
  referenceCost: Prisma.Decimal;
};

type ResolvedLine = {
  productId: string;
  variantId: string | null;
  name: string;
  trackStock: boolean;
  tracking: TrackingInput | null;
  components: BundleComponent[] | null;
  quantity: Prisma.Decimal;
  unitPrice: Prisma.Decimal;
  costPrice: Prisma.Decimal;
  lineSubtotal: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
};

const optionalDecimal = (value: number | Prisma.Decimal | undefined) =>
  value === undefined ? undefined : toDecimal(value);

/** 409 PRICE_CHANGED: the till charged a price the catalogue no longer has. */
export function priceChanged(
  details: Array<{ productId: string; variantId: string | null; expected: string; actual: string; name: string }>,
) {
  const first = details[0]!;
  return new AppError(
    409,
    "PRICE_CHANGED",
    `The price of ${first.name} is now ${first.actual}, not ${first.expected}. Refresh prices and try again.`,
    { lines: details },
  );
}

async function resolveLines(tx: Prisma.TransactionClient, businessId: string, input: RecordSaleInput) {
  const lines: ResolvedLine[] = [];
  const changed: Parameters<typeof priceChanged>[0] = [];

  for (const item of input.items) {
    const product = await tx.product.findFirst({ where: { id: item.productId, businessId } });
    if (!product) throw notFound("Product not found");
    if (product.status !== "ACTIVE") throw conflict(`Product ${product.name} is archived and cannot be sold`);

    let variant: {
      id: string;
      sellingPrice: Prisma.Decimal;
      costPrice: Prisma.Decimal;
      status: string;
      name: string;
    } | null = null;
    if (item.variantId) {
      variant = await tx.productVariant.findFirst({
        where: { id: item.variantId, businessId, productId: product.id },
        select: { id: true, sellingPrice: true, costPrice: true, status: true, name: true },
      });
      if (!variant) throw notFound("Product variant not found");
      if (variant.status !== "ACTIVE") throw conflict(`Variant ${variant.name} is archived and cannot be sold`);
    }
    const name = variant ? `${product.name} — ${variant.name}` : product.name;

    let components: BundleComponent[] | null = null;
    if (product.isBundle) {
      if (item.batches?.length || item.serials?.length) {
        throw conflict(`${product.name} is a bundle: its parts are picked from stock automatically`);
      }
      const parts = await tx.productBundleItem.findMany({
        where: { businessId, bundleProductId: product.id },
        include: {
          componentProduct: { select: { trackStock: true, status: true, costPrice: true, name: true } },
          componentVariant: { select: { costPrice: true, status: true } },
        },
        orderBy: { createdAt: "asc" },
      });
      if (parts.length === 0) throw conflict(`Bundle ${product.name} has no parts yet`);
      components = parts.map((part) => {
        if (
          part.componentProduct.status !== "ACTIVE" ||
          (part.componentVariant && part.componentVariant.status !== "ACTIVE")
        ) {
          throw conflict(`Bundle ${product.name} contains ${part.componentProduct.name}, which is archived`);
        }
        return {
          productId: part.componentProductId,
          variantId: part.componentVariantId,
          trackStock: part.componentProduct.trackStock,
          perBundle: toDecimal(part.quantity),
          referenceCost: toDecimal(part.componentVariant?.costPrice ?? part.componentProduct.costPrice),
        };
      });
    }

    const catalogPrice = toDecimal(variant ? variant.sellingPrice : product.sellingPrice);
    if (input.priceCheck === "enforce" && item.expectedUnitPrice !== undefined && !item.overrideUnitPrice) {
      const expected = toDecimal(item.expectedUnitPrice);
      if (!expected.eq(catalogPrice)) {
        changed.push({
          productId: product.id,
          variantId: variant?.id ?? null,
          name,
          expected: expected.toFixed(2),
          actual: catalogPrice.toFixed(2),
        });
      }
    }
    const unitPrice = item.overrideUnitPrice ?? catalogPrice;
    const quantity = toDecimal(item.quantity);
    const priced = priceLine({
      unitPrice,
      quantity,
      taxRate: toDecimal(product.taxRate),
      discountAmount: optionalDecimal(item.discountAmount),
      discountPercent: optionalDecimal(item.discountPercent),
    });

    lines.push({
      productId: product.id,
      variantId: variant?.id ?? null,
      name,
      trackStock: product.trackStock,
      tracking: item.batches?.length || item.serials?.length ? { batches: item.batches, serials: item.serials } : null,
      components,
      quantity,
      unitPrice,
      costPrice: toDecimal(variant ? variant.costPrice : product.costPrice),
      ...priced,
    });
  }

  if (changed.length > 0) throw priceChanged(changed);
  return lines;
}

export async function recordSale(tx: Prisma.TransactionClient, actor: SaleActor, input: RecordSaleInput) {
  const { businessId } = actor;

  // ---- 1. Tenant-scoped resolution of every id ----
  const branch = await tx.branch.findFirst({ where: { id: input.branchId, businessId } });
  if (!branch) throw notFound("Branch not found");
  if (branch.status !== "ACTIVE") throw conflict("This branch is archived and cannot record sales");
  const warehouse = await tx.warehouse.findFirst({
    where: { id: input.warehouseId, businessId, branchId: branch.id },
  });
  if (!warehouse) throw notFound("Warehouse not found");
  if (warehouse.status !== "ACTIVE") throw conflict("This warehouse is archived and cannot record sales");
  // An employee assigned to some branches sells only there.
  assertBranchAccess(branch.id);

  let customer: { id: string; fullName: string } | null = null;
  if (input.customerId) {
    customer = await tx.customer.findFirst({
      where: { id: input.customerId, businessId },
      select: { id: true, fullName: true },
    });
    if (!customer) throw notFound("Customer not found");
  }

  // ---- 2. Lines and totals ----
  const lines = await resolveLines(tx, businessId, input);
  const totals = priceCart(lines, {
    discountAmount: optionalDecimal(input.discountAmount),
    discountPercent: optionalDecimal(input.discountPercent),
  });

  if (!actor.canOverrideDiscount && totals.discountAmount.gt(0)) {
    const settings = await tx.businessSettings.findUnique({
      where: { businessId },
      select: { maxDiscountPercent: true },
    });
    const limit = settings?.maxDiscountPercent ?? null;
    if (!withinDiscountLimit(totals, limit)) {
      throw new AppError(
        403,
        "DISCOUNT_LIMIT_EXCEEDED",
        `Discounts above ${toDecimal(limit!).toFixed(2)}% need a manager`,
      );
    }
  }

  // ---- 3. Who pays what ----
  let type: SaleType;
  let payments: SettledPayment[];
  let second: Awaited<ReturnType<typeof checkForeignCash>> = null;
  let paid: Prisma.Decimal;
  let tendered: Prisma.Decimal;
  let change = ZERO;
  if (input.settle.mode === "legacy") {
    type = input.settle.type;
    paid = type === "CASH" ? totals.totalAmount : ZERO;
    tendered = paid;
    payments = type === "CASH" && paid.gt(0) ? [{ method: "CASH", amount: paid, reference: null, foreign: null }] : [];
  } else {
    second = await checkForeignCash(
      tx,
      businessId,
      input.settle.tenders.flatMap((tender) => (tender.foreign ? [tender.foreign] : [])),
      { offline: input.offline ?? false },
    );
    let settlement;
    try {
      settlement = settleTenders(totals.totalAmount, input.settle.tenders);
    } catch (error) {
      if (error instanceof TenderError) throw conflict(error.message);
      throw error;
    }
    paid = settlement.paid;
    tendered = settlement.tendered;
    change = settlement.change;
    payments = settlement.payments;
    type = settlement.remainder.gt(0) ? "CREDIT" : "CASH";
  }
  const remainder = totals.totalAmount.minus(paid);
  if (type === "CREDIT") {
    if (!customer) throw conflict("A customer is needed to put the unpaid part on account");
    if (!input.dueDate) throw conflict("A due date is needed to put the unpaid part on account");
  }

  // ---- 4. Numbers (fixed order: sale, invoice, receipt) ----
  const saleNumber = await nextSequenceNumber(tx, { businessId, kind: "sale", prefix: "S" });
  const invoiceNumber = await nextSequenceNumber(tx, { businessId, kind: "invoice", prefix: "INV" });
  const receiptNumber = input.withReceipt
    ? await nextSequenceNumber(tx, { businessId, kind: "receipt", prefix: "R" })
    : null;

  const soldAt = input.soldAt ?? new Date();
  const sale = await tx.sale.create({
    data: {
      businessId,
      branchId: branch.id,
      warehouseId: warehouse.id,
      customerId: customer?.id ?? null,
      cashierId: actor.userId,
      saleNumber,
      type,
      status: "COMPLETED",
      channel: input.channel,
      sessionId: input.sessionId ?? null,
      terminalId: input.terminalId ?? null,
      salesOrderId: input.salesOrderId ?? null,
      clientTransactionId: input.clientTransactionId ?? null,
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      taxAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
      notes: input.notes ?? null,
      soldAt,
    },
  });

  if (input.beforeStock) await input.beforeStock(tx, sale.id);

  // ---- 5. Stock: never sell stock without a ledger row ----
  const stockLines = lines.flatMap((line) =>
    line.components
      ? line.components.filter((part) => part.trackStock)
      : line.trackStock
        ? [{ productId: line.productId, variantId: line.variantId }]
        : [],
  );
  await lockStockLines(
    tx,
    stockLines.map((line) => ({
      businessId,
      warehouseId: warehouse.id,
      productId: line.productId,
      variantId: line.variantId,
    })),
  );

  const items = [];
  for (const line of lines) {
    if (line.components) {
      items.push(
        await sellBundleLine(tx, {
          businessId,
          saleId: sale.id,
          warehouseId: warehouse.id,
          userId: actor.userId,
          line,
        }),
      );
      continue;
    }
    let movementId: string | null = null;
    let costPrice = line.costPrice;
    if (line.trackStock) {
      await assertSufficientStock(tx, {
        businessId,
        warehouseId: warehouse.id,
        productId: line.productId,
        variantId: line.variantId,
        quantity: line.quantity,
      });
      const movement = await applyStockMovement(tx, {
        businessId,
        warehouseId: warehouse.id,
        productId: line.productId,
        variantId: line.variantId,
        type: "SALE_OUT",
        quantity: line.quantity.negated(),
        tracking: line.tracking,
        referenceType: "SALE",
        referenceId: sale.id,
        createdById: actor.userId,
      });
      movementId = movement.id;
      costPrice = movement.unitCost;
    } else if (line.tracking) {
      throw conflict("Batch or serial details were given for a product that does not track stock");
    }
    items.push(
      await tx.saleItem.create({
        data: {
          businessId,
          saleId: sale.id,
          productId: line.productId,
          variantId: line.variantId,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          discountAmount: line.discountAmount,
          taxAmount: line.taxAmount,
          totalAmount: line.totalAmount,
          costPriceSnapshot: costPrice,
          movementId,
        },
      }),
    );
  }

  // ---- 6. Invoice ----
  const fullyPaid = remainder.lte(0);
  const invoice = await tx.invoice.create({
    data: {
      businessId,
      saleId: sale.id,
      customerId: customer?.id ?? null,
      invoiceNumber,
      status: fullyPaid ? "PAID" : paid.gt(0) ? "PARTIALLY_PAID" : "ISSUED",
      subtotal: totals.subtotal,
      discountAmount: totals.discountAmount,
      taxAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
      amountPaid: paid,
      amountDue: fullyPaid ? ZERO : remainder,
      dueDate: fullyPaid ? null : (input.dueDate ?? null),
      paidAt: fullyPaid ? soldAt : null,
    },
  });

  // ---- 7. Debt for whatever is left, within the customer's credit ----
  let debt = null;
  let customerBalance: string | null = null;
  if (!fullyPaid) {
    const eligibility = await checkCreditEligibility(tx, {
      businessId,
      customerId: customer!.id,
      amount: remainder,
    });
    if (!eligibility.allowed) {
      throw conflict(
        `Credit sale rejected: customer is not eligible for this amount (reason: ${eligibility.reason}, available credit: ${eligibility.availableCredit})`,
      );
    }
    debt = await tx.customerDebt.create({
      data: {
        businessId,
        customerId: customer!.id,
        invoiceId: invoice.id,
        principalAmount: totals.totalAmount,
        amountPaid: paid,
        outstandingAmount: remainder,
        dueDate: input.dueDate!,
        status: paid.gt(0) ? "PARTIALLY_PAID" : "PENDING",
      },
    });
  }

  // ---- 8. Payments, one per tender ----
  const createdPayments = [];
  for (const payment of payments) {
    const row = await tx.payment.create({
      data: {
        businessId,
        invoiceId: invoice.id,
        customerId: customer?.id ?? null,
        method: payment.method as PaymentMethod,
        kind: "RECEIPT",
        amount: payment.amount,
        status: "COMPLETED",
        sessionId: input.sessionId ?? null,
        reference: payment.reference,
        tenderCurrency: payment.foreign?.currency ?? null,
        tenderAmount: payment.foreign?.amount ?? null,
        exchangeRate: payment.foreign?.rate ?? null,
        receivedById: actor.userId,
        paidAt: soldAt,
      },
    });
    await tx.paymentAllocation.create({
      data: { businessId, paymentId: row.id, invoiceId: invoice.id, debtId: debt?.id ?? null, amount: payment.amount },
    });
    createdPayments.push(row);
  }
  if (debt) {
    const balance = await recalculateCustomerBalance(tx, { businessId, customerId: customer!.id });
    customerBalance = balance.currentBalance;
  }

  // ---- 9. Receipt ----
  let receipt = null;
  if (receiptNumber) {
    const snapshot = await buildReceiptSnapshot(tx, {
      businessId,
      branchName: branch.name,
      terminalId: input.terminalId ?? null,
      cashierId: actor.userId,
      customerName: customer?.fullName ?? null,
      saleNumber,
      invoiceNumber,
      soldAt,
      lines,
      totals,
      payments,
      tendered,
      change,
      amountDue: fullyPaid ? ZERO : remainder,
      offline: input.offline ?? false,
      second: second ?? (receiptNumber ? await secondCurrency(tx, businessId) : null),
    });
    receipt = await tx.receipt.create({
      data: {
        businessId,
        saleId: sale.id,
        receiptNumber,
        sessionId: input.sessionId ?? null,
        terminalId: input.terminalId ?? null,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        issuedAt: soldAt,
      },
    });
  }

  await writeAudit(
    {
      businessId,
      userId: actor.userId,
      action: "sale.create",
      entityType: "Sale",
      entityId: sale.id,
      metadata: {
        saleNumber,
        invoiceNumber,
        type,
        channel: input.channel,
        totalAmount: money(totals.totalAmount),
        ...(input.clientTransactionId ? { clientTransactionId: input.clientTransactionId } : {}),
      },
      ipAddress: actor.ipAddress,
    },
    tx,
  );

  await emitEvent(tx, businessId, "sale.completed", {
    saleId: sale.id,
    saleNumber,
    invoiceId: invoice.id,
    invoiceNumber,
    type,
    channel: input.channel ?? null,
    branchId: branch.id,
    customerId: customer?.id ?? null,
    totalAmount: money(totals.totalAmount),
    amountPaid: money(invoice.amountPaid),
    amountDue: money(invoice.amountDue),
    soldAt: sale.soldAt.toISOString(),
  });

  return { sale, items, invoice, payments: createdPayments, debt, customerBalance, receipt, change, tendered };
}

async function buildReceiptSnapshot(
  tx: Prisma.TransactionClient,
  args: {
    businessId: string;
    branchName: string;
    terminalId: string | null;
    cashierId: string;
    customerName: string | null;
    saleNumber: string;
    invoiceNumber: string;
    soldAt: Date;
    lines: ResolvedLine[];
    totals: ReturnType<typeof priceCart>;
    payments: SettledPayment[];
    tendered: Prisma.Decimal;
    change: Prisma.Decimal;
    amountDue: Prisma.Decimal;
    offline: boolean;
    second: { currency: string; rate: Prisma.Decimal; step: Prisma.Decimal } | null;
  },
): Promise<ReceiptSnapshot> {
  const second = args.second;
  const [business, terminal, cashier] = await Promise.all([
    tx.business.findUniqueOrThrow({ where: { id: args.businessId }, select: { name: true, currency: true } }),
    args.terminalId
      ? tx.posTerminal.findUnique({ where: { id: args.terminalId }, select: { name: true } })
      : Promise.resolve(null),
    tx.user.findUnique({ where: { id: args.cashierId }, select: { fullName: true } }),
  ]);
  return {
    businessName: business.name,
    branchName: args.branchName,
    terminalName: terminal?.name ?? null,
    cashierName: cashier?.fullName ?? null,
    customerName: args.customerName,
    saleNumber: args.saleNumber,
    invoiceNumber: args.invoiceNumber,
    currency: business.currency,
    soldAt: args.soldAt.toISOString(),
    lines: args.lines.map((line) => ({
      name: line.name,
      quantity: line.quantity.toFixed(3),
      unitPrice: line.unitPrice.toFixed(2),
      discountAmount: line.discountAmount.toFixed(2),
      taxAmount: line.taxAmount.toFixed(2),
      totalAmount: line.totalAmount.toFixed(2),
    })),
    subtotal: args.totals.subtotal.toFixed(2),
    discountAmount: args.totals.discountAmount.toFixed(2),
    taxAmount: args.totals.taxAmount.toFixed(2),
    totalAmount: args.totals.totalAmount.toFixed(2),
    payments: args.payments.map((payment) => ({
      method: payment.method as ReceiptSnapshot["payments"][number]["method"],
      amount: payment.amount.toFixed(2),
      reference: payment.reference,
      ...(payment.foreign
        ? { tenderCurrency: payment.foreign.currency, tenderAmount: payment.foreign.amount.toFixed(2) }
        : {}),
    })),
    tendered: args.tendered.toFixed(2),
    change: args.change.toFixed(2),
    amountDue: args.amountDue.toFixed(2),
    offline: args.offline,
    // The same figures in the second currency, at the rate of the sale.
    ...(second
      ? {
          second: {
            currency: second.currency,
            rate: second.rate.toString(),
            totalAmount: askFor(args.totals.totalAmount, second.rate, second.step).toFixed(2),
            change: changeIn(args.change, second.rate, second.step).toFixed(2),
            amountDue: askFor(args.amountDue, second.rate, second.step).toFixed(2),
          },
        }
      : {}),
  };
}

/**
 * A bundle line has no movement of its own. Each part is issued with a
 * SALE_OUT movement whose reference is the sale item, so a return can find
 * and reverse exactly those movements. The line's cost is what the parts cost.
 */
async function sellBundleLine(
  tx: Prisma.TransactionClient,
  args: { businessId: string; saleId: string; warehouseId: string; userId: string; line: ResolvedLine },
) {
  const { line } = args;
  const saleItem = await tx.saleItem.create({
    data: {
      businessId: args.businessId,
      saleId: args.saleId,
      productId: line.productId,
      variantId: line.variantId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.discountAmount,
      taxAmount: line.taxAmount,
      totalAmount: line.totalAmount,
      movementId: null,
    },
  });

  let totalCost = ZERO;
  for (const part of line.components!) {
    const partQuantity = part.perBundle.times(line.quantity);
    if (!part.trackStock) {
      totalCost = totalCost.plus(partQuantity.times(part.referenceCost));
      continue;
    }
    await assertSufficientStock(tx, {
      businessId: args.businessId,
      warehouseId: args.warehouseId,
      productId: part.productId,
      variantId: part.variantId,
      quantity: partQuantity,
    });
    const movement = await applyStockMovement(tx, {
      businessId: args.businessId,
      warehouseId: args.warehouseId,
      productId: part.productId,
      variantId: part.variantId,
      type: "SALE_OUT",
      quantity: partQuantity.negated(),
      referenceType: BUNDLE_SALE_REFERENCE,
      referenceId: saleItem.id,
      createdById: args.userId,
    });
    totalCost = totalCost.plus(movement.totalCost);
  }

  return tx.saleItem.update({
    where: { id: saleItem.id },
    data: { costPriceSnapshot: totalCost.dividedBy(line.quantity).toDecimalPlaces(4) },
  });
}

/** `referenceType` of the part movements of a bundle sale line; `referenceId` is the sale item. */
export const BUNDLE_SALE_REFERENCE = "SALE_BUNDLE_ITEM";

/** Whether the signed-in member may exceed the discount limit. */
export function canOverrideDiscount(permissions: readonly string[]) {
  return permissions.includes("pos.discount_override");
}
