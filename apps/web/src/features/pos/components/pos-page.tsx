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
import { Banknote, CloudOff, Minus, Percent, Plus, ScanLine, ShoppingCart, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { DateField, TextareaField } from "@/components/ui/form-field";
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
import { cn } from "@/lib/utils";
import * as posApi from "../api";
import { posKeys, useCurrentSession } from "../hooks";
import { cartLineKey, incrementQuantity, type CartLine } from "../lib/cart";
import { previewCartTotals } from "../lib/cart-totals";
import { decimalStringToJsonNumber } from "../lib/decimal-math";
import { cacheCatalog, cachedCatalog, enqueueSale, findInCatalog, isNetworkFailure } from "../lib/offline-store";
import { newClientTransactionId, previewTenders, type TenderDraft } from "../lib/tenders";
import { currencyKeys, secondOf, useCurrency } from "@/features/currency/api";
import { askFor, changeIn, formatSecond, toBase } from "@/features/currency/lib/convert";
import { useOfflineSync } from "../use-offline-sync";
import { CustomerPicker } from "./customer-picker";
import { CloseDrawerModal, DrawerBar, OpenDrawerPanel } from "./drawer";
import { ReceiptView } from "./receipt-view";
import { CartThumb, ProductTile, ShortcutBar } from "./pos-grid";
import { newTender, TenderPanel } from "./tender-panel";
import { VariantPickerModal } from "./variant-picker-modal";
import { CustomerTrustNotice } from "@/features/customers/components/trust";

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
          <h1 className="page-title">{t("title")}</h1>
          <p className="mt-1 text-sm text-muted">{t("description")}</p>
        </div>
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
  // A second currency (shillings) the till takes cash in; the last rate seen stays usable offline.
  const currency = useCurrency(sync.online);
  const second = secondOf(currency.data);
  const currencies = second && currency.data ? { base: currency.data.baseCurrency, second } : null;
  const mobileMoney = useQuery({
    queryKey: ["pos", "mobile-money"],
    queryFn: posApi.getMobileMoney,
    staleTime: 5 * 60_000,
    enabled: sync.online,
  });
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
  const firstTender = tenders[0] ?? newTender("CASH");
  const effectiveTenders = tenders.every((tender) => !tender.amount.trim())
    ? [
        {
          ...firstTender,
          amount: firstTender.currency && second ? askFor(preview.totalAmount, second) : preview.totalAmount,
        },
      ]
    : tenders;
  const tenderPreview = previewTenders(preview.totalAmount, effectiveTenders, second);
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
          ...(tender.currency && second
            ? { currency: tender.currency, exchangeRate: decimalStringToJsonNumber(second.rate) }
            : {}),
          paymentRequestId: tender.charge?.status === "SUCCEEDED" ? tender.charge.id : undefined,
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
    const prompt = effectiveTenders.find((tender) => tender.charge && tender.charge.status !== "SUCCEEDED");
    if (prompt?.charge && ["PENDING", "PROCESSING"].includes(prompt.charge.status)) return t("mobile.stillWaiting");
    if (prompt?.charge?.status === "UNKNOWN") return t("mobile.unknown");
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
      payments: payload.tenders.map((tender) =>
        tender.currency && second
          ? {
              method: tender.method,
              amount: toBase(String(tender.amount), second.rate),
              reference: tender.reference ?? null,
              tenderCurrency: tender.currency,
              tenderAmount: tender.amount.toFixed(2),
            }
          : { method: tender.method, amount: tender.amount.toFixed(2), reference: tender.reference ?? null },
      ),
      tendered: tenderPreview.tendered,
      change: tenderPreview.change,
      amountDue: "0.00",
      offline: true,
      ...(second
        ? {
            second: {
              currency: second.currency,
              rate: second.rate,
              totalAmount: askFor(preview.totalAmount, second),
              change: changeIn(tenderPreview.change, second),
              amountDue: "0",
            },
          }
        : {}),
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
      } else if (error instanceof ApiError && error.code === "RATE_CHANGED") {
        await queryClient.invalidateQueries({ queryKey: currencyKeys.settings });
        description = t("tender.rateChanged");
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

  const scanRef = React.useRef<HTMLInputElement | null>(null);
  const discountRef = React.useRef<HTMLInputElement | null>(null);
  const customerRef = React.useRef<HTMLDivElement | null>(null);
  const [category, setCategory] = React.useState<string>("");
  const [gridPage, setGridPage] = React.useState(1);
  const [discountOpen, setDiscountOpen] = React.useState<Set<string>>(new Set());

  function focusCustomer() {
    customerRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }

  function onPageKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "F2") {
      event.preventDefault();
      scanRef.current?.focus();
      return;
    }
    if (event.key === "F3") {
      event.preventDefault();
      focusCustomer();
      return;
    }
    if (event.key === "F4") {
      event.preventDefault();
      discountRef.current?.focus();
      discountRef.current?.select();
      return;
    }
    if (event.key === "F7") {
      event.preventDefault();
      router.push("/sales");
      return;
    }
    if (event.key === "F9") {
      event.preventDefault();
      lastQtyRef.current?.focus();
      lastQtyRef.current?.select();
      return;
    }
    if (event.key === "F12" || (event.key === "Enter" && event.ctrlKey)) {
      event.preventDefault();
      if (!confirmOpen) requestCheckout();
    }
  }

  const lastIndex = lines.length - 1;
  const items = catalog?.items ?? [];
  const categories = Array.from(
    new Map(
      items
        .filter((item) => item.categoryId && item.categoryName)
        .map((item) => [item.categoryId!, item.categoryName!]),
    ),
  ).sort((a, b) => a[1].localeCompare(b[1]));
  const visibleItems = category ? items.filter((item) => item.categoryId === category) : items;
  const pageSize = 15;
  const pageCount = Math.max(1, Math.ceil(visibleItems.length / pageSize));
  const currentPage = Math.min(gridPage, pageCount);
  const pageItems = visibleItems.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const imageOf = new Map(items.map((item) => [cartLineKey(item.productId, item.variantId), item.imageUrl ?? null]));
  const itemCount = lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);

  return (
    <div onKeyDown={onPageKeyDown}>
      <DrawerBar session={session} sync={sync} onClose={() => setCloseOpen(true)} />
      {/* Phones: the cart sits below the products, so a bar above the tabs shows it and leads there. */}
      {lines.length ? (
        <a
          href="#pos-cart"
          className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+6.25rem)] z-30 flex items-center gap-3 rounded-2xl bg-brand px-4 py-3 text-paper shadow-[0_12px_28px_-10px_rgb(7_87_248/0.8)] xl:hidden"
        >
          <ShoppingCart className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="flex-1 text-sm font-semibold">
            {t("cart.bar", { count: formatQuantity(String(itemCount), { maximumFractionDigits: 3 }) })}
          </span>
          <span className="font-display text-lg font-bold">{formatMoney(preview.totalAmount)}</span>
        </a>
      ) : null}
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

      <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="min-w-0 space-y-4">
          <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
            {sync.online ? (
              <ProductPicker
                label={t("searchLabel")}
                placeholder={t("searchPlaceholder")}
                autoFocus
                openOnFocus={false}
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
            <form onSubmit={scan} className="flex items-end gap-2">
              <div className="relative flex-1">
                <ScanLine
                  className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <input
                  ref={scanRef}
                  aria-label={t("scanLabel")}
                  placeholder={t("scanPlaceholder")}
                  value={scanCode}
                  disabled={!canCreate || submitting || scanning}
                  onChange={(event) => setScanCode(event.target.value)}
                  className="h-11 w-full rounded-xl border border-line bg-paper pl-10 pr-3 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-brand"
                />
              </div>
              <Button
                type="submit"
                variant="secondary"
                className="h-11"
                disabled={!scanCode.trim() || scanning || submitting}
              >
                {t("scan")}
              </Button>
            </form>
          </div>

          {items.length ? (
            <>
              <div
                className="no-scrollbar -mx-3.5 flex gap-2 overflow-x-auto px-3.5 sm:mx-0 sm:flex-wrap sm:px-0"
                role="group"
                aria-label={t("grid.categories")}
              >
                {[["", t("grid.all")] as [string, string], ...categories].map(([id, name]) => (
                  <button
                    key={id || "all"}
                    type="button"
                    aria-pressed={category === id}
                    onClick={() => {
                      setCategory(id);
                      setGridPage(1);
                    }}
                    className={cn(
                      "h-10 shrink-0 whitespace-nowrap rounded-xl border px-4 text-sm font-semibold transition",
                      category === id
                        ? "border-brand bg-brand text-paper shadow-[0_6px_16px_-8px_rgb(7_87_248/0.7)]"
                        : "border-line bg-paper text-ink hover:border-brand/40",
                    )}
                  >
                    {name}
                  </button>
                ))}
              </div>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-5">
                {pageItems.map((item) => (
                  <li key={cartLineKey(item.productId, item.variantId)}>
                    <ProductTile item={item} disabled={!canCreate || submitting} onAdd={() => addCatalogItem(item)} />
                  </li>
                ))}
              </ul>
              {pageCount > 1 ? (
                <nav className="flex items-center justify-center gap-1" aria-label={t("grid.pages")}>
                  {Array.from({ length: pageCount }, (_, index) => index + 1)
                    .filter((page) => page === 1 || page === pageCount || Math.abs(page - currentPage) <= 2)
                    .map((page) => (
                      <button
                        key={page}
                        type="button"
                        aria-current={page === currentPage ? "page" : undefined}
                        onClick={() => setGridPage(page)}
                        className={cn(
                          "h-9 min-w-9 rounded-lg border px-2 text-sm font-semibold",
                          page === currentPage
                            ? "border-brand bg-brand text-paper"
                            : "border-line bg-paper text-ink hover:border-brand/40",
                        )}
                      >
                        {page}
                      </button>
                    ))}
                </nav>
              ) : null}
            </>
          ) : catalog ? (
            <EmptyState icon={ShoppingCart} title={t("grid.empty")} description={t("grid.emptyDescription")} />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-5">
              {Array.from({ length: 10 }, (_, index) => (
                <Skeleton key={index} className="h-44 rounded-2xl" />
              ))}
            </div>
          )}
        </div>

        <section
          id="pos-cart"
          aria-label={t("cart.title")}
          className="h-fit scroll-mt-24 space-y-4 rounded-2xl border border-line/80 bg-paper p-4 shadow-[var(--shadow-card)] xl:sticky xl:top-20"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl font-bold">{t("cart.title")}</h2>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="border-red-200 text-red-600 hover:bg-red-50"
              disabled={!lines.length || submitting}
              onClick={resetCart}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {t("cart.clear")}
            </Button>
          </div>

          <div ref={customerRef}>
            <CustomerPicker
              label={t("customer")}
              value={customer}
              onChange={setCustomer}
              disabled={submitting || !sync.online}
              required={onAccount}
            />
            <CustomerTrustNotice customerId={customer?.id ?? null} onAccount={onAccount} />
          </div>

          {lines.length === 0 ? (
            <EmptyState icon={ShoppingCart} title={t("emptyCart")} description={t("emptyCartDescription")} />
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line" aria-label={t("cartCaption")}>
              {lines.map((line, index) => (
                <li key={line.key} className="p-3">
                  <div className="flex items-start gap-3">
                    <CartThumb url={imageOf.get(line.key) ?? null} name={line.productName} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink">{line.productName}</p>
                      <p className="truncate text-xs text-muted">
                        {line.sku}
                        {line.variantName ? ` · ${line.variantName}` : ""} · {formatMoney(line.unitPrice)}
                      </p>
                    </div>
                    <p className="text-sm font-bold tabular-nums">
                      {preview.lines[index] ? formatMoney(preview.lines[index].lineTotal) : "—"}
                    </p>
                  </div>
                  <div className="mt-2 flex items-center gap-2 pl-[52px]">
                    <div className="flex items-center rounded-lg border border-line">
                      <button
                        type="button"
                        aria-label={t("cart.less", { name: line.productName })}
                        disabled={submitting || line.trackingMethod === "SERIAL" || Number(line.quantity) <= 1}
                        onClick={() => updateLine(line.key, { quantity: incrementQuantity(line.quantity, "-1") })}
                        className="flex h-8 w-8 items-center justify-center text-brand disabled:text-muted/50"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <input
                        ref={index === lastIndex ? lastQtyRef : undefined}
                        aria-label={t("quantity")}
                        inputMode="decimal"
                        value={line.quantity}
                        disabled={submitting || line.trackingMethod === "SERIAL"}
                        onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                        className="h-8 w-16 border-x border-line bg-paper text-center text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-brand"
                      />
                      <button
                        type="button"
                        aria-label={t("cart.more", { name: line.productName })}
                        disabled={submitting || line.trackingMethod === "SERIAL"}
                        onClick={() => updateLine(line.key, { quantity: incrementQuantity(line.quantity) })}
                        className="flex h-8 w-8 items-center justify-center text-brand disabled:text-muted/50"
                      >
                        <Plus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-expanded={discountOpen.has(line.key) || Number(line.discountAmount) > 0}
                      onClick={() =>
                        setDiscountOpen((previous) => {
                          const next = new Set(previous);
                          if (next.has(line.key)) next.delete(line.key);
                          else next.add(line.key);
                          return next;
                        })
                      }
                      className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-muted hover:bg-canvas hover:text-ink"
                    >
                      <Percent className="h-3.5 w-3.5" aria-hidden="true" />
                      {t("lineDiscount")}
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setLines((existing) => existing.filter((row) => row.key !== line.key))}
                      aria-label={t("removeLine")}
                      className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg text-red-500 hover:bg-red-50"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  {discountOpen.has(line.key) || Number(line.discountAmount) > 0 ? (
                    <div className="mt-2 pl-[52px]">
                      <input
                        aria-label={t("lineDiscount")}
                        inputMode="decimal"
                        value={line.discountAmount}
                        disabled={submitting}
                        onChange={(event) => updateLine(line.key, { discountAmount: event.target.value })}
                        className="h-8 w-28 rounded-lg border border-line bg-paper px-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
                      />
                    </div>
                  ) : null}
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
                      className="mt-2 h-9 w-full rounded-lg border border-line bg-paper px-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-brand"
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted">
                {t("cart.subtotal", { count: formatQuantity(String(itemCount), { maximumFractionDigits: 3 }) })}
              </dt>
              <dd className="font-semibold">{formatMoney(preview.subtotal)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">{t("tax")}</dt>
              <dd className="font-semibold">{formatMoney(preview.taxAmount)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt>
                <label htmlFor="pos-order-discount" className="text-muted">
                  {t("orderDiscount")}
                </label>
              </dt>
              <dd>
                <input
                  id="pos-order-discount"
                  ref={discountRef}
                  inputMode="decimal"
                  value={orderDiscount}
                  disabled={submitting}
                  onChange={(event) => setOrderDiscount(event.target.value)}
                  className="h-9 w-28 rounded-lg border border-line bg-paper px-2 text-right text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-brand"
                />
              </dd>
            </div>
            {catalog?.maxDiscountPercent && !catalog.canOverrideDiscount ? (
              <p className="text-right text-xs text-muted">
                {t("discountLimit", { percent: catalog.maxDiscountPercent })}
              </p>
            ) : null}
          </dl>
          <div className="flex items-center justify-between rounded-xl bg-blue-50 px-4 py-3">
            <span className="font-display text-lg font-bold text-ink">{t("total")}</span>
            <span className="text-right">
              <span className="block font-display text-2xl font-bold text-ink">{formatMoney(preview.totalAmount)}</span>
              {second ? (
                <span className="block text-sm font-semibold text-muted">
                  ≈ {formatSecond(askFor(preview.totalAmount, second), second.currency)}
                </span>
              ) : null}
            </span>
          </div>

          <TenderPanel
            tenders={tenders}
            onChange={setTenders}
            total={preview.totalAmount}
            preview={tenderPreview}
            disabled={submitting}
            currencies={currencies}
            mobile={
              mobileMoney.data?.available
                ? { sessionId: session.id, customerId: customer?.id, online: sync.online }
                : undefined
            }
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
          <details className="rounded-xl border border-line px-3 py-2 text-sm">
            <summary className="cursor-pointer font-medium text-muted">{t("notes")}</summary>
            <TextareaField
              label={t("notes")}
              value={notes}
              disabled={submitting}
              onChange={(event) => setNotes(event.target.value)}
              wrapperClassName="mt-2"
            />
          </details>

          {formError ? (
            <p role="alert" className="text-sm text-red-700">
              {formError}
            </p>
          ) : null}

          <Button
            type="button"
            size="lg"
            className="h-14 w-full text-base"
            disabled={!canCreate || submitting || lines.length === 0}
            onClick={requestCheckout}
            aria-keyshortcuts="F12"
          >
            <Banknote className="h-5 w-5" aria-hidden="true" />
            <span>{sync.online ? t("checkout") : t("offline.checkout")}</span>
            <span className="opacity-80">— {formatMoney(preview.totalAmount)}</span>
            <kbd className="ml-auto rounded-md bg-paper/20 px-1.5 py-0.5 text-xs">F12</kbd>
          </Button>
        </section>
      </div>

      <ShortcutBar
        onScan={() => scanRef.current?.focus()}
        onCustomer={focusCustomer}
        onDiscount={() => discountRef.current?.focus()}
        onHistory={() => router.push("/sales")}
        onPay={requestCheckout}
      />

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
