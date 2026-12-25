import type { SalesOrderStatus } from "@prisma/client";

/** Blueprint 6.6: sales follow controlled state transitions. */
const TRANSITIONS: Record<SalesOrderStatus, SalesOrderStatus[]> = {
  QUOTATION: ["CONFIRMED", "FULFILLED", "CANCELLED"],
  CONFIRMED: ["FULFILLED", "CANCELLED"],
  FULFILLED: [],
  CANCELLED: [],
};

export function canTransition(from: SalesOrderStatus, to: SalesOrderStatus) {
  return TRANSITIONS[from].includes(to);
}

/** A quotation past its validity date can no longer be confirmed or fulfilled. */
export function isExpired(order: { status: SalesOrderStatus; validUntil: Date | null }, now = new Date()) {
  return order.status === "QUOTATION" && order.validUntil !== null && order.validUntil.getTime() < now.getTime();
}

export const SALES_ORDER_REFERENCE = "SALES_ORDER";
