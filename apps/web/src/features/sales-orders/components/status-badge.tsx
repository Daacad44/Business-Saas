import type { SalesOrderStatus } from "@daljir/types";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

const VARIANT = { QUOTATION: "info", CONFIRMED: "warning", FULFILLED: "success", CANCELLED: "neutral" } as const;

export function OrderStatusBadge({ status, expired }: { status: SalesOrderStatus; expired?: boolean }) {
  const t = useTranslations("salesOrders.status");
  if (expired) return <Badge variant="danger">{t("EXPIRED")}</Badge>;
  return <Badge variant={VARIANT[status]}>{t(status)}</Badge>;
}

export function isQuoteExpired(order: { status: SalesOrderStatus; validUntil: string | null }) {
  return order.status === "QUOTATION" && order.validUntil !== null && new Date(order.validUntil).getTime() < Date.now();
}
