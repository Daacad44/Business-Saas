"use client";

import type {
  CashierSessionDetail,
  CustomerSummary,
  PosCatalog,
  PosCatalogItem,
  ProductSummary,
  ProductVariantSummary,
  ReceiptSnapshot,
} from "@daljir/types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudOff, ShoppingCart, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Card } from "@/components/ui/form";
import { DateField, TextareaField, TextField } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { listProductVariants } from "@/features/inventory/api";
import { lookupBarcode } from "@/features/inventory/control-api";
import { inventoryKeys } from "@/features/inventory/hooks";
import { parseSerialList } from "@/features/inventory/lib/tracking";
import { saleErrorMessage } from "@/features/sales/lib/sale-error-message";
import { ProductPicker } from "@/features/shared/product-picker";
import { ApiError } from "@/lib/api";
import { getSession } from "@/lib/auth";
import { formatDateTime, formatMoney, formatQuantity } from "@/lib/format";
import { isNonNegativeDecimal, isPositiveDecimal, userFacingError } from "@/lib/form-resolver";
import { useHasPermission } from "@/lib/permissions";
import * as posApi from "../api";
import { posKeys, useCurrentSession } from "../hooks";
import { cartLineKey, incrementQuantity, type CartLine } from "../lib/cart";
import { previewCartTotals } from "../lib/cart-totals";
import { decimalStringToJsonNumber } from "../lib/decimal-math";
import { cacheCatalog, cachedCatalog, enqueueSale, findInCatalog, isNetworkFailure } from "../lib/offline-store";
import { newClientTransactionId, previewTenders, type TenderDraft } from "../lib/tenders";
import { useOfflineSync } from "../use-offline-sync";
import { CustomerPicker } from "./customer-picker";
import { CloseDrawerModal, DrawerBar, OpenDrawerPanel } from "./drawer";
import { ReceiptView } from "./receipt-view";
import { newTender, TenderPanel } from "./tender-panel";
import { VariantPickerModal } from "./variant-picker-modal";

function defaultDueDate(): string {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const drawerKey = (businessId: string, userId: string) => `daljir-pos-drawer:${businessId}:${userId}`;

function rememberDrawer(owner: { businessId: string; userId: string }, session: CashierSessionDetail | null) {
  try {
    if (session) localStorage.setItem(drawerKey(owner.businessId, owner.userId), JSON.stringify(session));
    else localStorage.removeItem(drawerKey(owner.businessId, owner.userId));
  } catch {
    // Storage off: the till still works online.
  }
}

function rememberedDrawer(owner: { businessId: string; userId: string }): CashierSessionDetail | null {
  try {
    const raw = localStorage.getItem(drawerKey(owner.businessId, owner.userId));
    return raw ? (JSON.parse(raw) as CashierSessionDetail) : null;
  } catch {
    return null;
  }
}

export function PosPage() {
  const t = useTranslations("pos");
  const tc = useTranslations("common");
  const me = useQuery({ queryKey: ["session"], queryFn: getSession });
  const businessId = me.data?.currentMembership?.businessId;
  const businessName = me.data?.currentMembership?.businessName ?? "";
  const userId = me.data?.user.id;
  const owner = React.useMemo(
    () => (businessId && userId ? { businessId, userId, businessName } : null),
    [businessId, userId, businessName],
  );
  const current = useCurrentSession();
  const terminalId = current.data?.terminalId ?? null;
  const syncOwner = React.useMemo(() => (owner ? { ...owner, terminalId } : null), [owner, terminalId]);
  const sync = useOfflineSync(syncOwner);

  React.useEffect(() => {
    if (owner && current.isSuccess) rememberDrawer(owner, current.data);
  }, [owner, current.isSuccess, current.data]);

  if (me.isLoading || current.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  // Offline: keep selling into the drawer this device last saw open.
  const offlineDrawer = current.isError && owner && isNetworkFailure(current.error) ? rememberedDrawer(owner) : null;
  const drawer = current.data ?? offlineDrawer;

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.2em] text-brand">{t("eyebrow")}</p>
          <h1 className="mt-1 font-display text-4xl">{t("title")}</h1>
        </div>
        <p className="text-xs text-muted">{t("shortcuts")}</p>
      </div>
      {drawer && owner ? (
        <Register key={drawer.id} session={drawer} owner={owner} sync={sync} />
      ) : current.isError && !offlineDrawer ? (
        isNetworkFailure(current.error) ? (
          <EmptyState
            icon={CloudOff}
            title={t("offline.noDrawerTitle")}
            description={t("offline.noDrawerDescription")}
          />
        ) : (
          <ErrorState
            description={userFacingError(current.error, tc("error"), tc("forbidden"))}
            onRetry={() => current.refetch()}
          />
        )
      ) : (
        <OpenDrawerPanel />
      )}
    </div>
  );
}

function Register({
  session,
  owner,
  sync,
}: {
  session: CashierSessionDetail;
  owner: { businessId: string; userId: string; businessName: string };
  sync: ReturnType<typeof useOfflineSync>;
}) {
  const t = useTranslations("pos");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const canCreate = useHasPermission("sales.create");

  const [lines, setLines] = React.useState<CartLine[]>([]);
  const [orderDiscount, setOrderDiscount] = React.useState("0.00");
  const [notes, setNotes] = React.useState("");
  const [customer, setCustomer] = React.useState<CustomerSummary | null>(null);
  const [dueDate, setDueDate] = React.useState(defaultDueDate);
  const [tenders, setTenders] = React.useState<TenderDraft[]>(() => [newTender("CASH")]);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [closeOpen, setCloseOpen] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [offlineReceipt, setOfflineReceipt] = React.useState<ReceiptSnapshot | null>(null);
  const [catalog, setCatalog] = React.useState<PosCatalog | null>(null);
  const [pendingProduct, setPendingProduct] = React.useState<ProductSummary | null>(null);
  const [variantOptions, setVariantOptions] = React.useState<ProductVariantSummary[] | null>(null);
  const [variantError, setVariantError] = React.useState<unknown>(null);
  const [variantLoading, setVariantLoading] = React.useState(false);
  const [scanCode, setScanCode] = React.useState("");
  const [scanning, setScanning] = React.useState(false);
  // One id per cart: a retry after a lost answer is recognised, not sold twice.
  const transactionId = React.useRef(newClientTransactionId());
  const lastQtyRef = React.useRef<HTMLInputElement | null>(null);

  const preview = previewCartTotals(lines, orderDiscount);
  // No amounts typed: the customer pays the total in cash, the most common checkout.
  const effectiveTenders = tenders.every((tender) => !tender.amount.trim())
    ? [{ ...(tenders[0] ?? newTender("CASH")), amount: preview.totalAmount }]
    : tenders;
  const tenderPreview = previewTenders(preview.totalAmount, effectiveTenders);
  const onAccount = Number(tenderPreview.remainder) > 0;

  const loadCatalog = React.useCallback(async () => {
    try {
      const fresh = await posApi.getCatalog(session.terminalId);
      setCatalog(fresh);
      await cacheCatalog(owner.businessId, fresh).catch(() => undefined);
      return fresh;
    } catch {
      const cached = await cachedCatalog(owner.businessId, session.terminalId).catch(() => null);
      if (cached) setCatalog(cached);
      return cached;
    }
  }, [owner.businessId, session.terminalId]);

  React.useEffect(() => {
    // Loaded after mount (network, then IndexedDB); nothing is set during the effect itself.
    const timer = window.setTimeout(() => void loadCatalog(), 0);
    // Prices and stock change during the day: refresh the saved catalogue every 10 minutes
    // and as soon as the connection is back.
    const refresh = window.setInterval(() => void loadCatalog(), 10 * 60_000);
    const online = () => void loadCatalog();
    window.addEventListener("online", online);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(refresh);
      window.removeEventListener("online", online);
    };
  }, [loadCatalog]);

  function addLine(line: Omit<CartLine, "key" | "quantity" | "discountAmount" | "serials">, quantity = "1") {
    const key = cartLineKey(line.productId, line.variantId);
    setLines((existing) => {
      const found = existing.find((row) => row.key === key);
      if (found) {
        return existing.map((row) =>
          row.key === key && row.trackingMethod !== "SERIAL"
            ? { ...row, quantity: incrementQuantity(row.quantity, quantity) }
            : row,
        );
      }
      return [
        ...existing,
        {
          ...line,
          key,
          // A serial-tracked line starts empty: its quantity is the number of serials entered.
          quantity: line.trackingMethod === "SERIAL" ? "0.000" : incrementQuantity("0", quantity),
          discountAmount: "0.00",
          serials: "",
        },
      ];
    });
    setFormError(null);
  }

  function addProduct(product: ProductSummary, variant?: ProductVariantSummary, quantity = "1") {
    addLine(
      {
        productId: product.id,
        variantId: variant?.id ?? null,
        productName: product.name,
        variantName: variant?.name ?? null,
        sku: variant?.sku ?? product.sku,
        unitPrice: variant?.sellingPrice ?? product.sellingPrice,
        taxRate: product.taxRate,
        trackingMethod: product.trackingMethod,
      },
      quantity,
    );
  }

  function addCatalogItem(item: PosCatalogItem) {
    addLine({
      productId: item.productId,
      variantId: item.variantId,
      productName: item.name,
      variantName: null,
      sku: item.sku ?? "",
      unitPrice: item.unitPrice,
      taxRate: item.taxRate,
      trackingMethod: item.trackingMethod as CartLine["trackingMethod"],
    });
  }

  async function onPickerSelect(product: ProductSummary) {
    if (!product.hasVariants) {
      addProduct(product);
      return;
    }
    setPendingProduct(product);
    setVariantOptions(null);
    setVariantError(null);
    setVariantLoading(true);
    try {
      const variants = await queryClient.fetchQuery({
        queryKey: inventoryKeys.productVariants(product.id),
        queryFn: () => listProductVariants(product.id),
      });
      const active = variants.filter((variant) => variant.status === "ACTIVE");
      if (active.length <= 1) {
        addProduct(product, active[0]);
        setPendingProduct(null);
      } else {
        setVariantOptions(active);
      }
    } catch (error) {
      setVariantError(error);
    } finally {
      setVariantLoading(false);
    }
  }

  /** Barcode scanners type the code and press Enter. Offline, the cached catalogue answers. */
  async function scan(event: React.FormEvent) {
    event.preventDefault();
    const code = scanCode.trim();
    if (!code) return;
    setScanning(true);
    try {
      const found = await lookupBarcode(code);
      const packQuantity = found.packUnit ? found.packUnit.conversionFactor : "1";
      if (found.variant) addProduct(found.product, found.variant, packQuantity);
      else if (found.product.hasVariants) await onPickerSelect(found.product);
      else addProduct(found.product, undefined, packQuantity);
      setScanCode("");
    } catch (error) {
      // Offline, the saved catalogue answers; online, it also knows SKUs the barcode lookup does not.
      const offline = isNetworkFailure(error);
      const notFound = error instanceof ApiError && error.status === 404;
      const cached = catalog && (offline || notFound) ? findInCatalog(catalog, code, !offline) : null;
      if (cached) {
        addCatalogItem(cached);
        setScanCode("");
      } else {
        toast({ title: userFacingError(error, t("scanNotFound"), tc("forbidden")), variant: "error" });
      }
    } finally {
      setScanning(false);
    }
  }

  const updateLine = (key: string, patch: Partial<CartLine>) =>
    setLines((existing) => existing.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  function buildPayload(): posApi.CheckoutPayload {
    return {
      sessionId: session.id,
      clientTransactionId: transactionId.current,
      customerId: customer?.id,
      items: lines.map((line) => ({
        productId: line.productId,
        variantId: line.variantId ?? undefined,
        quantity: decimalStringToJsonNumber(line.quantity),
        unitPrice: decimalStringToJsonNumber(line.unitPrice),
        discountAmount: decimalStringToJsonNumber(line.discountAmount),
        ...(line.trackingMethod === "SERIAL" ? { serials: parseSerialList(line.serials) } : {}),
      })),
      discountAmount: decimalStringToJsonNumber(orderDiscount),
      tenders: effectiveTenders
        .filter((tender) => Number(tender.amount) > 0)
        .map((tender) => ({
          method: tender.method as posApi.Tender["method"],
          amount: decimalStringToJsonNumber(tender.amount),
          reference: tender.reference.trim() || undefined,
        })),
      dueDate: onAccount ? new Date(`${dueDate}T00:00:00`).toISOString() : undefined,
      notes: notes.trim() || undefined,
    };
  }

  function validateCart(): string | null {
    if (!canCreate) return tc("forbidden");
    if (lines.length === 0) return t("emptyCart");
    for (const line of lines) {
      if (line.trackingMethod === "SERIAL" && parseSerialList(line.serials).length === 0) {
        return t("serialsRequired", { name: line.productName });
      }
      if (!isPositiveDecimal(line.quantity)) return t("invalidQuantity");
      if (!isNonNegativeDecimal(line.discountAmount)) return t("invalidDiscount");
    }
    if (!isNonNegativeDecimal(orderDiscount)) return t("invalidDiscount");
    if (!tenderPreview.valid) return t("tender.invalid");
    if (onAccount && !customer) return t("tender.customerRequired");
    if (onAccount && !dueDate) return t("dueDateRequired");
    if (onAccount && !sync.online) return t("offline.payInFull");
    return null;
  }

  function requestCheckout() {
    const message = validateCart();
    if (message) {
      setFormError(message);
      toast({ title: message, variant: "error" });
      return;
    }
    setFormError(null);
    setConfirmOpen(true);
  }

  function resetCart() {
    setLines([]);
    setOrderDiscount("0.00");
    setNotes("");
    setCustomer(null);
    setTenders([newTender("CASH")]);
    transactionId.current = newClientTransactionId();
  }

  /** The till's own slip for a sale it could not send yet. */
  function offlineSnapshot(payload: posApi.CheckoutPayload, soldAt: string): ReceiptSnapshot {
    return {
      businessName: owner.businessName,
      branchName: null,
      terminalName: session.terminalName,
      cashierName: session.cashierName,
      customerName: customer?.fullName ?? null,
      saleNumber: payload.clientTransactionId.slice(-8).toUpperCase(),
      invoiceNumber: null,
      currency: catalog?.currency ?? "",
      soldAt,
      lines: lines.map((line, index) => ({
        name: line.variantName ? `${line.productName} — ${line.variantName}` : line.productName,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountAmount: preview.lines[index]?.discountAmount ?? "0.00",
        taxAmount: preview.lines[index]?.taxAmount ?? "0.00",
        totalAmount: preview.lines[index]?.lineTotal ?? "0.00",
      })),
      subtotal: preview.subtotal,
      discountAmount: preview.discountAmount,
      taxAmount: preview.taxAmount,
      totalAmount: preview.totalAmount,
      payments: payload.tenders.map((tender) => ({
        method: tender.method,
        amount: tender.amount.toFixed(2),
        reference: tender.reference ?? null,
      })),
      tendered: tenderPreview.tendered,
      change: tenderPreview.change,
      amountDue: "0.00",
      offline: true,
    };
  }

  async function saveOffline(payload: posApi.CheckoutPayload) {
    const soldAt = new Date().toISOString();
    const receipt = offlineSnapshot(payload, soldAt);
    await enqueueSale({
      clientTransactionId: payload.clientTransactionId,
      businessId: owner.businessId,
      userId: owner.userId,
      transaction: { ...payload, clientCreatedAt: soldAt },
      receipt,
      attempts: 0,
      lastError: null,
    });
    await sync.refreshCount();
    setOfflineReceipt(receipt);
    resetCart();
  }

  async function repriceFromCatalog() {
    const fresh = await loadCatalog();
    if (!fresh) return;
    setLines((existing) =>
      existing.map((line) => {
        const item = fresh.items.find((row) => row.productId === line.productId && row.variantId === line.variantId);
        return item ? { ...line, unitPrice: item.unitPrice, taxRate: item.taxRate } : line;
      }),
    );
  }

  async function confirmSale() {
    if (submitting) return;
    const message = validateCart();
    if (message) {
      setConfirmOpen(false);
      setFormError(message);
      return;
    }
    setSubmitting(true);
    const payload = buildPayload();
    try {
      if (!sync.online) {
        await saveOffline(payload);
        setConfirmOpen(false);
        return;
      }
      const result = await posApi.checkout(payload);
      await queryClient.invalidateQueries({ queryKey: posKeys.current });
      toast({ title: t("saleCompleted"), variant: "success" });
      setConfirmOpen(false);
      resetCart();
      router.push(`/pos/receipts/${result.id}?new=1`);
    } catch (error) {
      if (isNetworkFailure(error)) {
        try {
          await saveOffline(payload);
          setConfirmOpen(false);
          return;
        } catch (storeError) {
          setFormError(userFacingError(storeError, tc("error"), tc("forbidden")));
          setConfirmOpen(false);
          return;
        }
      }
      setConfirmOpen(false);
      let description: string;
      if (error instanceof ApiError && error.code === "PRICE_CHANGED") {
        await repriceFromCatalog();
        description = t("priceChanged");
      } else if (error instanceof ApiError && error.code === "DISCOUNT_LIMIT_EXCEEDED") {
        description = error.message;
      } else if (error instanceof ApiError && error.code === "SESSION_CLOSED") {
        await queryClient.invalidateQueries({ queryKey: posKeys.current });
        description = error.message;
      } else {
        description = saleErrorMessage(error, (key) => t(key), tc("error"), tc("forbidden"));
      }
      setFormError(description);
      toast({ title: description, variant: "error" });
    } finally {
      setSubmitting(false);
    }
  }

  function onPageKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "F2") {
      event.preventDefault();
      lastQtyRef.current?.focus();
      lastQtyRef.current?.select();
      return;
    }
    if (event.key === "F4" || (event.key === "Enter" && event.ctrlKey)) {
      event.preventDefault();
      if (!confirmOpen) requestCheckout();
    }
  }

  const lastIndex = lines.length - 1;

  return (
    <div onKeyDown={onPageKeyDown}>
      <DrawerBar session={session} sync={sync} onClose={() => setCloseOpen(true)} />
      {sync.conflicts.length > 0 ? (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900"
        >
          <span>{t("offline.conflicts", { count: sync.conflicts.length })}</span>
          <Button size="sm" variant="ghost" onClick={sync.dismissConflicts}>
            {tc("close")}
          </Button>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          {sync.online ? (
            <ProductPicker
              label={t("searchLabel")}
              placeholder={t("searchPlaceholder")}
              autoFocus
              clearOnSelect
              onSelect={onPickerSelect}
              disabled={!canCreate || submitting}
            />
          ) : (
            <p className="rounded-2xl border border-dashed border-line p-3 text-sm text-muted">
              {catalog ? t("offline.scanOnly") : t("offline.noCatalog")}
              {catalog ? (
                <span className="mt-1 block text-xs">
                  {t("offline.catalogAge", { time: formatDateTime(catalog.generatedAt) })}
                </span>
              ) : null}
            </p>
          )}
          <form onSubmit={scan} className="flex gap-2">
            <input
              aria-label={t("scanLabel")}
              placeholder={t("scanPlaceholder")}
              value={scanCode}
              disabled={!canCreate || submitting || scanning}
              onChange={(event) => setScanCode(event.target.value)}
              className="h-11 flex-1 rounded-xl border border-line bg-paper px-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
            />
            <Button type="submit" variant="secondary" disabled={!scanCode.trim() || scanning || submitting}>
              {t("scan")}
            </Button>
          </form>

          {lines.length === 0 ? (
            <EmptyState icon={ShoppingCart} title={t("emptyCart")} description={t("emptyCartDescription")} />
          ) : (
            <div className="overflow-x-auto rounded-3xl border border-line bg-paper">
              <table className="w-full min-w-max border-collapse text-sm">
                <caption className="sr-only">{t("cartCaption")}</caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs font-semibold uppercase tracking-wide text-muted">
                    <th scope="col" className="px-4 py-3">
                      {t("item")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {t("price")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {t("quantity")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {t("lineDiscount")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {t("lineTotal")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      <span className="sr-only">{tc("actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={line.key} className="border-b border-line last:border-0">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-ink">{line.productName}</p>
                        <p className="text-xs text-muted">
                          {line.sku}
                          {line.variantName ? ` · ${line.variantName}` : ""}
                        </p>
                        {line.trackingMethod === "SERIAL" ? (
                          <input
                            aria-label={t("serialsFor", { name: line.productName })}
                            placeholder={t("serialsPlaceholder")}
                            value={line.serials ?? ""}
                            disabled={submitting}
                            onChange={(event) =>
                              updateLine(line.key, {
                                serials: event.target.value,
                                quantity: `${parseSerialList(event.target.value).length}.000`,
                              })
                            }
                            className="mt-2 h-9 w-full min-w-56 rounded-lg border border-line bg-paper px-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-brand"
                          />
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right">{formatMoney(line.unitPrice)}</td>
                      <td className="px-4 py-3">
                        <input
                          ref={index === lastIndex ? lastQtyRef : undefined}
                          aria-label={t("quantity")}
                          inputMode="decimal"
                          value={line.quantity}
                          disabled={submitting || line.trackingMethod === "SERIAL"}
                          onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                          className="h-10 w-24 rounded-xl border border-line bg-paper px-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={t("lineDiscount")}
                          inputMode="decimal"
                          value={line.discountAmount}
                          disabled={submitting}
                          onChange={(event) => updateLine(line.key, { discountAmount: event.target.value })}
                          className="h-10 w-24 rounded-xl border border-line bg-paper px-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">
                        {preview.lines[index] ? formatMoney(preview.lines[index].lineTotal) : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={submitting}
                          onClick={() => setLines((existing) => existing.filter((row) => row.key !== line.key))}
                          aria-label={t("removeLine")}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <Card className="h-fit space-y-4">
          <div className="rounded-2xl bg-canvas/70 p-4 text-sm">
            <dl className="space-y-1">
              <div className="flex justify-between">
                <dt>{t("subtotal")}</dt>
                <dd>{formatMoney(preview.subtotal)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>{t("discount")}</dt>
                <dd>{formatMoney(preview.discountAmount)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>{t("tax")}</dt>
                <dd>{formatMoney(preview.taxAmount)}</dd>
              </div>
              <div className="flex justify-between font-display text-2xl text-ink">
                <dt>{t("total")}</dt>
                <dd>{formatMoney(preview.totalAmount)}</dd>
              </div>
            </dl>
          </div>

          <TextField
            label={t("orderDiscount")}
            inputMode="decimal"
            value={orderDiscount}
            disabled={submitting}
            description={
              catalog?.maxDiscountPercent && !catalog.canOverrideDiscount
                ? t("discountLimit", { percent: catalog.maxDiscountPercent })
                : undefined
            }
            onChange={(event) => setOrderDiscount(event.target.value)}
          />

          <TenderPanel
            tenders={tenders}
            onChange={setTenders}
            total={preview.totalAmount}
            preview={tenderPreview}
            disabled={submitting}
          />

          <CustomerPicker
            label={t("customer")}
            value={customer}
            onChange={setCustomer}
            disabled={submitting || !sync.online}
            required={onAccount}
          />
          {onAccount ? (
            <DateField
              label={t("dueDate")}
              required
              value={dueDate}
              disabled={submitting}
              onChange={(event) => setDueDate(event.target.value)}
            />
          ) : null}
          <TextareaField
            label={t("notes")}
            value={notes}
            disabled={submitting}
            onChange={(event) => setNotes(event.target.value)}
          />

          {formError ? (
            <p role="alert" className="text-sm text-red-700">
              {formError}
            </p>
          ) : null}

          <Button
            type="button"
            className="w-full"
            disabled={!canCreate || submitting || lines.length === 0}
            onClick={requestCheckout}
          >
            {sync.online ? t("checkout") : t("offline.checkout")}
          </Button>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => {
          if (!submitting) setConfirmOpen(false);
        }}
        onConfirm={confirmSale}
        pending={submitting}
        title={t("confirmTitle")}
        description={t("confirmTenders", {
          total: formatMoney(preview.totalAmount),
          items: formatQuantity(String(lines.length), { maximumFractionDigits: 0 }),
          change: formatMoney(tenderPreview.change),
          remainder: formatMoney(tenderPreview.remainder),
        })}
        confirmLabel={t("confirmSale")}
      />

      <CloseDrawerModal
        key={closeOpen ? "open" : "closed"}
        session={session}
        open={closeOpen}
        onClose={() => setCloseOpen(false)}
        pendingSync={sync.pending}
      />

      <Modal
        open={Boolean(offlineReceipt)}
        onClose={() => setOfflineReceipt(null)}
        title={t("offline.savedTitle")}
        description={t("offline.savedDescription")}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOfflineReceipt(null)}>
              {tc("close")}
            </Button>
            <Button onClick={() => window.print()}>{t("receipt.print")}</Button>
          </>
        }
      >
        {offlineReceipt ? <ReceiptView receipt={offlineReceipt} receiptNumber={null} /> : null}
      </Modal>

      <VariantPickerModal
        open={Boolean(pendingProduct) && ((variantOptions?.length ?? 0) > 1 || variantLoading || Boolean(variantError))}
        onClose={() => {
          setPendingProduct(null);
          setVariantOptions(null);
          setVariantError(null);
        }}
        productName={pendingProduct?.name ?? ""}
        variants={variantOptions ?? []}
        isLoading={variantLoading}
        isError={Boolean(variantError)}
        error={variantError}
        onRetry={() => {
          if (pendingProduct) void onPickerSelect(pendingProduct);
        }}
        onSelect={(variant) => {
          if (!pendingProduct) return;
          addProduct(pendingProduct, variant);
          setPendingProduct(null);
          setVariantOptions(null);
        }}
      />
    </div>
  );
}
