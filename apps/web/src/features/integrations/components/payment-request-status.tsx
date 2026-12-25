"use client";

import type { PaymentRequestStatus } from "@daljir/types";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";

const VARIANT: Record<PaymentRequestStatus, "success" | "warning" | "danger" | "info" | "neutral"> = {
  PENDING: "info",
  PROCESSING: "info",
  SUCCEEDED: "success",
  FAILED: "danger",
  UNKNOWN: "warning",
  CANCELLED: "neutral",
};

export function PaymentRequestBadge({ status }: { status: PaymentRequestStatus }) {
  const t = useTranslations("paymentRequests");
  return <Badge variant={VARIANT[status]}>{t(`status.${status}`)}</Badge>;
}
