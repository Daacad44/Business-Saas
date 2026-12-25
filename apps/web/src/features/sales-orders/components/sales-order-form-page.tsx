"use client";

import type { CustomerSummary, ProductSummary, ProductVariantSummary } from "@daljir/types";
import { useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Card } from "@/components/ui/form";
import { DateField, SelectField, TextareaField, TextField } from "@/components/ui/form-field";
import { useToast } from "@/components/ui/toast";
import { listProductVariants } from "@/features/inventory/api";
import { inventoryKeys, useBranches, useWarehouses } from "@/features/inventory/hooks";
import { CustomerPicker } from "@/features/pos/components/customer-picker";
import { VariantPickerModal } from "@/features/pos/components/variant-picker-modal";
import { cartLineKey, incrementQuantity, type CartLine } from "@/features/pos/lib/cart";
import { previewCartTotals } from "@/features/pos/lib/cart-totals";
import { decimalStringToJsonNumber } from "@/features/pos/lib/decimal-math";
import { warehouseBranchId } from "@/features/pos/lib/locations";
import { ProductPicker } from "@/features/shared/product-picker";
import { formatMoney } from "@/lib/format";
import { isNonNegativeDecimal, isPositiveDecimal, userFacingError } from "@/lib/form-resolver";
import { useCreateSalesOrder } from "../hooks";

/** A new quotation. Prices come from the catalogue; the server fixes them when it saves. */
export function SalesOrderFormPage() {
  const t = useTranslations("salesOrders");
  const tc = useTranslations("common");
  const tp = useTranslations("pos");
  const { toast } = useToast();
  const router = useRouter();
  const queryClient = useQueryClient();
  const branches = useBranches();
  const warehouses = useWarehouses();
  const create = useCreateSalesOrder();

  const [branchId, setBranchId] = React.useState("");
  const [warehouseId, setWarehouseId] = React.useState("");
  const [customer, setCustomer] = React.useState<CustomerSummary | null>(null);
  const [lines, setLines] = React.useState<CartLine[]>([]);
  const [discount, setDiscount] = React.useState("0.00");
  const [validUntil, setValidUntil] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<{ product: ProductSummary; variants: ProductVariantSummary[] } | null>(
    null,
  );

  const branch = branchId || (branches.data ?? []).find((row) => row.isDefault)?.id || branches.data?.[0]?.id || "";
  const options = (warehouses.data ?? []).filter((row) => warehouseBranchId(row) === branch);
  const warehouse = warehouseId || options.find((row) => row.isDefault)?.id || options[0]?.id || "";
  const preview = previewCartTotals(lines, discount);

  function add(product: ProductSummary, variant?: ProductVariantSummary) {
    const key = cartLineKey(product.id, variant?.id ?? null);
    setLines((existing) =>
      existing.some((line) => line.key === key)
        ? existing.map((line) => (line.key === key ? { ...line, quantity: incrementQuantity(line.quantity) } : line))
        : [
            ...existing,
            {
              key,
              productId: product.id,
              variantId: variant?.id ?? null,
              productName: product.name,
              variantName: variant?.name ?? null,
              sku: variant?.sku ?? product.sku,
              unitPrice: variant?.sellingPrice ?? product.sellingPrice,
              taxRate: product.taxRate,
              quantity: "1.000",
              discountAmount: "0.00",
            },
          ],
    );
  }

  async function onSelect(product: ProductSummary) {
    if (!product.hasVariants) return add(product);
    try {
      const variants = await queryClient.fetchQuery({
        queryKey: inventoryKeys.productVariants(product.id),
        queryFn: () => listProductVariants(product.id),
      });
      const active = variants.filter((variant) => variant.status === "ACTIVE");
      if (active.length === 1) add(product, active[0]);
      else setPending({ product, variants: active });
    } catch (err) {
      toast({ title: userFacingError(err, tc("error"), tc("forbidden")), variant: "error" });
    }
  }

  const update = (key: string, patch: Partial<CartLine>) =>
    setLines((existing) => existing.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (lines.length === 0) return setError(tp("emptyCart"));
    if (!branch || !warehouse) return setError(tp("warehouseRequired"));
    if (lines.some((line) => !isPositiveDecimal(line.quantity))) return setError(tp("invalidQuantity"));
    if (lines.some((line) => !isNonNegativeDecimal(line.discountAmount)) || !isNonNegativeDecimal(discount)) {
      return setError(tp("invalidDiscount"));
    }
    setError(null);
    try {
      const order = await create.mutateAsync({
        branchId: branch,
        warehouseId: warehouse,
        customerId: customer?.id,
        items: lines.map((line) => ({
          productId: line.productId,
          variantId: line.variantId ?? undefined,
          quantity: decimalStringToJsonNumber(line.quantity),
          discountAmount: decimalStringToJsonNumber(line.discountAmount),
        })),
        discountAmount: decimalStringToJsonNumber(discount),
        validUntil: validUntil ? new Date(`${validUntil}T23:59:59`).toISOString() : undefined,
        notes: notes.trim() || undefined,
      });
      toast({ title: t("created"), variant: "success" });
      router.push(`/sales-orders/${order.id}`);
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  return (
    <form onSubmit={submit}>
      <h1 className="font-display text-4xl">{t("newTitle")}</h1>
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <ProductPicker
            label={tp("searchLabel")}
            placeholder={tp("searchPlaceholder")}
            clearOnSelect
            onSelect={onSelect}
          />
          {lines.length === 0 ? (
            <EmptyState title={tp("emptyCart")} description={t("emptyLines")} />
          ) : (
            <div className="overflow-x-auto rounded-3xl border border-line bg-paper">
              <table className="w-full min-w-max border-collapse text-sm">
                <caption className="sr-only">{t("lines")}</caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs font-semibold uppercase tracking-wide text-muted">
                    <th scope="col" className="px-4 py-3">
                      {tp("item")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {tp("price")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {tp("quantity")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {tp("lineDiscount")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      {tp("lineTotal")}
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
                        <p className="font-semibold">{line.productName}</p>
                        <p className="text-xs text-muted">{line.variantName ?? line.sku}</p>
                      </td>
                      <td className="px-4 py-3 text-right">{formatMoney(line.unitPrice)}</td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={tp("quantity")}
                          inputMode="decimal"
                          value={line.quantity}
                          onChange={(event) => update(line.key, { quantity: event.target.value })}
                          className="h-10 w-24 rounded-xl border border-line bg-paper px-2 text-sm"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={tp("lineDiscount")}
                          inputMode="decimal"
                          value={line.discountAmount}
                          onChange={(event) => update(line.key, { discountAmount: event.target.value })}
                          className="h-10 w-24 rounded-xl border border-line bg-paper px-2 text-sm"
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">
                        {formatMoney(preview.lines[index]?.lineTotal ?? "0")}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={tp("removeLine")}
                          onClick={() => setLines((existing) => existing.filter((row) => row.key !== line.key))}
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
          <SelectField
            label={tp("branch")}
            required
            value={branch}
            onChange={(event) => {
              setBranchId(event.target.value);
              setWarehouseId("");
            }}
          >
            {(branches.data ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </SelectField>
          <SelectField
            label={tp("warehouse")}
            required
            value={warehouse}
            onChange={(event) => setWarehouseId(event.target.value)}
          >
            {options.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </SelectField>
          <CustomerPicker label={tp("customer")} value={customer} onChange={setCustomer} />
          <TextField
            label={tp("orderDiscount")}
            inputMode="decimal"
            value={discount}
            onChange={(event) => setDiscount(event.target.value)}
          />
          <DateField
            label={t("validUntil")}
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
          />
          <TextareaField label={tp("notes")} value={notes} onChange={(event) => setNotes(event.target.value)} />
          <dl className="space-y-1 rounded-2xl bg-canvas/70 p-4 text-sm">
            <div className="flex justify-between">
              <dt>{tp("subtotal")}</dt>
              <dd>{formatMoney(preview.subtotal)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>{tp("discount")}</dt>
              <dd>{formatMoney(preview.discountAmount)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>{tp("tax")}</dt>
              <dd>{formatMoney(preview.taxAmount)}</dd>
            </div>
            <div className="flex justify-between font-display text-2xl">
              <dt>{tp("total")}</dt>
              <dd>{formatMoney(preview.totalAmount)}</dd>
            </div>
          </dl>
          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={create.isPending}>
            {t("saveQuotation")}
          </Button>
        </Card>
      </div>
      <VariantPickerModal
        open={Boolean(pending)}
        onClose={() => setPending(null)}
        productName={pending?.product.name ?? ""}
        variants={pending?.variants ?? []}
        isLoading={false}
        isError={false}
        error={null}
        onRetry={() => undefined}
        onSelect={(variant) => {
          if (pending) add(pending.product, variant);
          setPending(null);
        }}
      />
    </form>
  );
}
