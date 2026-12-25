"use client";

import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { userFacingError } from "@/lib/form-resolver";
import * as posApi from "../api";
import { useReceipt } from "../hooks";
import { ReceiptView } from "./receipt-view";

export function PosReceiptPage({ saleId }: { saleId: string }) {
  const t = useTranslations("pos.receipt");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const isNew = useSearchParams().get("new") === "1";
  const receipt = useReceipt(saleId);
  const [printing, setPrinting] = React.useState(false);

  async function print() {
    setPrinting(true);
    try {
      // Counted first, so a reprint is always on record.
      await posApi.printReceipt(saleId);
      await receipt.refetch();
      window.print();
    } catch (error) {
      toast({ title: userFacingError(error, tc("error"), tc("forbidden")), variant: "error" });
    } finally {
      setPrinting(false);
    }
  }

  if (receipt.isLoading) return <Skeleton className="mx-auto h-96 w-full max-w-sm" />;
  if (receipt.isError || !receipt.data) {
    return (
      <ErrorState
        description={userFacingError(receipt.error, tc("error"), tc("forbidden"))}
        onRetry={() => receipt.refetch()}
      />
    );
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <Link href="/pos" className="inline-flex items-center gap-2 text-sm font-semibold text-brand">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {isNew ? t("nextSale") : t("backToPos")}
        </Link>
        <div className="flex items-center gap-3">
          {receipt.data.printCount > 0 ? (
            <span className="text-xs text-muted">{t("printedTimes", { count: receipt.data.printCount })}</span>
          ) : null}
          <Link href={`/sales/${saleId}`}>
            <Button variant="secondary">{t("viewSale")}</Button>
          </Link>
          <Button onClick={print} disabled={printing}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            {receipt.data.printCount > 0 ? t("reprint") : t("print")}
          </Button>
        </div>
      </div>
      <ReceiptView receipt={receipt.data.snapshot} receiptNumber={receipt.data.receiptNumber} />
    </div>
  );
}
