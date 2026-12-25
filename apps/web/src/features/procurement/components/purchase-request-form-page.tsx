"use client";

import type { ProductSummary } from "@daljir/types";
import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Card } from "@/components/ui/form";
import { DateField, SelectField, TextareaField } from "@/components/ui/form-field";
import { useToast } from "@/components/ui/toast";
import { useWarehouses } from "@/features/inventory/hooks";
import { ProductPicker } from "@/features/shared/product-picker";
import { isPositiveDecimal, userFacingError } from "@/lib/form-resolver";
import { useCreatePurchaseRequest } from "../hooks";

type Line = { key: string; product: ProductSummary; quantity: string; estimate: string };

/** Staff ask for stock. Variants are chosen when the buyer orders. */
export function PurchaseRequestFormPage() {
  const t = useTranslations("purchaseRequests");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const router = useRouter();
  const warehouses = useWarehouses();
  const create = useCreatePurchaseRequest();
  const [warehouseId, setWarehouseId] = React.useState("");
  const [neededBy, setNeededBy] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [lines, setLines] = React.useState<Line[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const warehouse = warehouseId || warehouses.data?.find((row) => row.isDefault)?.id || warehouses.data?.[0]?.id || "";

  function add(product: ProductSummary) {
    setLines((existing) =>
      existing.some((line) => line.product.id === product.id)
        ? existing
        : [
            ...existing,
            {
              key: product.id,
              product,
              quantity: "1",
              estimate: product.costPrice && Number(product.costPrice) > 0 ? product.costPrice : "",
            },
          ],
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (lines.length === 0) return setError(t("noLines"));
    if (lines.some((line) => !isPositiveDecimal(line.quantity))) return setError(t("quantityInvalid"));
    if (lines.some((line) => line.estimate && !isPositiveDecimal(line.estimate))) return setError(t("costInvalid"));
    setError(null);
    try {
      const request = await create.mutateAsync({
        warehouseId: warehouse,
        neededBy: neededBy ? new Date(`${neededBy}T00:00:00`).toISOString() : undefined,
        notes: notes.trim() || undefined,
        items: lines.map((line) => ({
          productId: line.product.id,
          quantity: Number(line.quantity),
          estimatedUnitCost: line.estimate ? Number(line.estimate) : undefined,
        })),
      });
      toast({ title: t("created"), variant: "success" });
      router.push(`/purchase-requests/${request.id}`);
    } catch (err) {
      setError(userFacingError(err, tc("error"), tc("forbidden")));
    }
  }

  const update = (key: string, patch: Partial<Line>) =>
    setLines((existing) => existing.map((line) => (line.key === key ? { ...line, ...patch } : line)));

  return (
    <form onSubmit={submit}>
      <h1 className="font-display text-4xl">{t("newTitle")}</h1>
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <ProductPicker label={t("addProduct")} clearOnSelect onSelect={add} />
          {lines.length === 0 ? (
            <EmptyState title={t("noLines")} description={t("noLinesDescription")} />
          ) : (
            <div className="overflow-x-auto rounded-3xl border border-line bg-paper">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{t("lines")}</caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs font-semibold uppercase tracking-wide text-muted">
                    <th scope="col" className="px-4 py-3">
                      {t("product")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {t("quantity")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      {t("estimatedCost")}
                    </th>
                    <th scope="col" className="px-4 py-3">
                      <span className="sr-only">{tc("actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => (
                    <tr key={line.key} className="border-b border-line last:border-0">
                      <td className="px-4 py-3">
                        <p className="font-semibold">{line.product.name}</p>
                        <p className="text-xs text-muted">{line.product.sku}</p>
                      </td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={t("quantity")}
                          inputMode="decimal"
                          value={line.quantity}
                          onChange={(event) => update(line.key, { quantity: event.target.value })}
                          className="h-10 w-24 rounded-xl border border-line bg-paper px-2"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          aria-label={t("estimatedCost")}
                          inputMode="decimal"
                          value={line.estimate}
                          onChange={(event) => update(line.key, { estimate: event.target.value })}
                          className="h-10 w-28 rounded-xl border border-line bg-paper px-2"
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={tc("delete")}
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
            label={t("warehouse")}
            required
            value={warehouse}
            onChange={(event) => setWarehouseId(event.target.value)}
          >
            {(warehouses.data ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </SelectField>
          <DateField label={t("neededBy")} value={neededBy} onChange={(event) => setNeededBy(event.target.value)} />
          <TextareaField label={t("notes")} value={notes} onChange={(event) => setNotes(event.target.value)} />
          {error ? (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={create.isPending}>
            {t("save")}
          </Button>
        </Card>
      </div>
    </form>
  );
}
