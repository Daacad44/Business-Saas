import type { PurchaseRequestStatus, SupplierInvoiceStatus } from "@daljir/types";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

const REQUEST = {
  DRAFT: "neutral",
  SUBMITTED: "info",
  APPROVED: "success",
  REJECTED: "danger",
  CONVERTED: "brand",
  CANCELLED: "neutral",
} as const;

const INVOICE = { MATCHED: "success", VARIANCE: "warning", APPROVED: "info" } as const;

export function RequestStatusBadge({ status }: { status: PurchaseRequestStatus }) {
  const t = useTranslations("purchaseRequests.status");
  return <Badge variant={REQUEST[status]}>{t(status)}</Badge>;
}

export function InvoiceStatusBadge({ status }: { status: SupplierInvoiceStatus }) {
  const t = useTranslations("supplierInvoices.status");
  return <Badge variant={INVOICE[status]}>{t(status)}</Badge>;
}
