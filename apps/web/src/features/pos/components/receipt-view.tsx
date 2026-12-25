"use client";

import type { ReceiptSnapshot } from "@daljir/types";
import { useTranslations } from "next-intl";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";

/** The till slip. Built only from the snapshot, so a reprint matches the original. */
export function ReceiptView({ receipt, receiptNumber }: { receipt: ReceiptSnapshot; receiptNumber: string | null }) {
  const t = useTranslations("pos.receipt");
  const tm = useTranslations("sales.method");
  return (
    <article className="pos-receipt mx-auto w-full max-w-sm rounded-2xl border border-line bg-paper p-5 font-mono text-sm text-ink print:max-w-none print:border-0 print:p-0">
      <header className="text-center">
        <p className="font-sans text-lg font-semibold">{receipt.businessName}</p>
        {receipt.branchName ? <p className="text-xs text-muted">{receipt.branchName}</p> : null}
        <p className="mt-2 text-xs">{formatDateTime(receipt.soldAt)}</p>
        <p className="text-xs">
          {receiptNumber ?? t("pendingNumber")} · {receipt.saleNumber}
        </p>
        {receipt.terminalName || receipt.cashierName ? (
          <p className="text-xs text-muted">
            {[receipt.terminalName, receipt.cashierName].filter(Boolean).join(" · ")}
          </p>
        ) : null}
        {receipt.customerName ? <p className="text-xs">{t("customer", { name: receipt.customerName })}</p> : null}
        {receipt.offline ? (
          <p className="mt-2 rounded-lg border border-dashed border-line px-2 py-1 text-xs">{t("offlineNotice")}</p>
        ) : null}
      </header>

      <table className="mt-4 w-full border-collapse text-xs">
        <caption className="sr-only">{t("items")}</caption>
        <tbody>
          {receipt.lines.map((line, index) => (
            <tr key={index} className="align-top">
              <td className="py-1 pr-2">
                <p>{line.name}</p>
                <p className="text-muted">
                  {formatQuantity(line.quantity)} × {formatMoney(line.unitPrice)}
                  {Number(line.discountAmount) > 0 ? ` − ${formatMoney(line.discountAmount)}` : ""}
                </p>
              </td>
              <td className="py-1 text-right">{formatMoney(line.totalAmount)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="mt-3 space-y-1 border-t border-dashed border-line pt-3 text-xs">
        <Row label={t("subtotal")} value={formatMoney(receipt.subtotal)} />
        {Number(receipt.discountAmount) > 0 ? (
          <Row label={t("discount")} value={`−${formatMoney(receipt.discountAmount)}`} />
        ) : null}
        {Number(receipt.taxAmount) > 0 ? <Row label={t("tax")} value={formatMoney(receipt.taxAmount)} /> : null}
        <Row label={t("total")} value={formatMoney(receipt.totalAmount)} strong />
        {receipt.payments.map((payment, index) => (
          <Row
            key={index}
            label={payment.reference ? `${tm(payment.method)} (${payment.reference})` : tm(payment.method)}
            value={formatMoney(payment.amount)}
          />
        ))}
        {Number(receipt.change) > 0 ? (
          <>
            <Row label={t("received")} value={formatMoney(receipt.tendered)} />
            <Row label={t("change")} value={formatMoney(receipt.change)} />
          </>
        ) : null}
        {Number(receipt.amountDue) > 0 ? (
          <Row label={t("onAccount")} value={formatMoney(receipt.amountDue)} strong />
        ) : null}
      </dl>
      <p className="mt-4 text-center text-xs text-muted">{t("thanks")}</p>
    </article>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? "flex justify-between text-sm font-semibold" : "flex justify-between"}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
