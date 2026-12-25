"use client";

import { useTranslations } from "next-intl";
import * as React from "react";
import { SelectField } from "@/components/ui/form-field";
import { Pagination } from "@/components/ui/pagination";
import { userFacingError } from "@/lib/form-resolver";
import { usePaymentRequests } from "../hooks";
import { PaymentRequestsTable } from "./payment-requests-table";

const STATUSES = ["PENDING", "PROCESSING", "SUCCEEDED", "FAILED", "UNKNOWN", "CANCELLED"] as const;

export function PaymentRequestsPage() {
  const t = useTranslations("paymentRequests");
  const tc = useTranslations("common");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(25);
  const [status, setStatus] = React.useState("");
  const requests = usePaymentRequests({ page, pageSize, status: status || undefined });

  return (
    <div>
      <h1 className="font-display text-4xl">{t("title")}</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted">{t("description")}</p>
      <div className="mt-6">
        <SelectField
          label={t("statusLabel")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="">{t("allStatuses")}</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`status.${value}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <div className="mt-4 space-y-4">
        <PaymentRequestsTable
          rows={requests.data?.data ?? []}
          isLoading={requests.isLoading}
          error={requests.isError ? userFacingError(requests.error, tc("error"), tc("forbidden")) : undefined}
          onRetry={() => requests.refetch()}
        />
        <Pagination
          page={page}
          pageSize={pageSize}
          totalItems={requests.data?.meta.total ?? 0}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
        />
      </div>
    </div>
  );
}
