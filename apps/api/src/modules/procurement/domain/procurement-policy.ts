import { Prisma, type PurchaseRequestStatus, type SupplierInvoiceStatus } from "@prisma/client";

/** Blueprint 6.8: requests move forward only. */
const REQUEST_TRANSITIONS: Record<PurchaseRequestStatus, PurchaseRequestStatus[]> = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: ["CONVERTED", "CANCELLED"],
  REJECTED: [],
  CONVERTED: [],
  CANCELLED: [],
};

export function canMoveRequest(from: PurchaseRequestStatus, to: PurchaseRequestStatus) {
  return REQUEST_TRANSITIONS[from].includes(to);
}

/**
 * Three-way match: what the supplier billed, what was received, and (with a
 * purchase order) what the received quantities cost at the ordered prices.
 * Anything that does not agree waits for a manager.
 */
export function matchInvoice(args: {
  billed: Prisma.Decimal;
  received: Prisma.Decimal;
  ordered: Prisma.Decimal | null;
}): { status: SupplierInvoiceStatus; variance: Prisma.Decimal } {
  const variance = args.billed.minus(args.received);
  const orderAgrees = args.ordered === null || args.ordered.eq(args.received);
  return { status: variance.isZero() && orderAgrees ? "MATCHED" : "VARIANCE", variance };
}

/** Cost for converting a request line: the buyer's figure, else the estimate, else the product's cost price. */
export function conversionCost(
  given: Prisma.Decimal | undefined,
  estimate: Prisma.Decimal | null,
  productCost: Prisma.Decimal,
): Prisma.Decimal | null {
  const cost = given ?? estimate ?? productCost;
  return cost.gt(0) ? cost : null;
}
