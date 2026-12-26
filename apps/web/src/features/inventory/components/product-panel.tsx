"use client";

import type { ProductSummary } from "@daljir/types";
import { ExternalLink, Package, Pencil } from "lucide-react";
import type * as React from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { formatMoney, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";

export function ProductThumb({ url, name, size = "md" }: { url: string | null; name: string; size?: "md" | "lg" }) {
  const dims = size === "lg" ? "h-40 w-full" : "h-10 w-10";
  if (url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- product photos live on arbitrary https hosts
      <img
        src={url}
        alt=""
        className={cn(
          "shrink-0 rounded-xl border border-line object-cover",
          dims,
          size === "lg" && "object-contain bg-canvas",
        )}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={cn("flex shrink-0 items-center justify-center rounded-xl bg-canvas text-brand", dims)}
    >
      {size === "lg" ? (
        <Package className="h-12 w-12 opacity-50" />
      ) : (
        <span className="text-sm font-bold">{name.slice(0, 1).toUpperCase()}</span>
      )}
    </span>
  );
}

function isLow(product: ProductSummary) {
  if (product.stockOnHand === null || product.stockOnHand === undefined) return false;
  const threshold = product.lowStockThreshold === null ? 0 : Number(product.lowStockThreshold);
  return Number(product.stockOnHand) <= threshold;
}

export function StockCell({ product }: { product: ProductSummary }) {
  const tp = useTranslations("productsPanel");
  if (product.stockOnHand === null || product.stockOnHand === undefined) return <span className="text-muted">—</span>;
  return (
    <span className={cn("font-semibold tabular-nums", isLow(product) ? "text-red-600" : "text-ink")}>
      {tp("units", { quantity: formatQuantity(product.stockOnHand) })}
    </span>
  );
}

/** A product at a glance beside the list; the full page holds everything else. */
export function ProductPanel({
  product,
  categoryName,
  onClose,
  onEdit,
}: {
  product: ProductSummary;
  categoryName?: string;
  onClose: () => void;
  onEdit?: () => void;
}) {
  const t = useTranslations("products");
  const tp = useTranslations("productsPanel");
  const tc = useTranslations("common");
  const rows: Array<[string, React.ReactNode]> = [
    [t("sku"), product.sku],
    [t("category"), categoryName ?? "—"],
    [t("sellingPrice"), formatMoney(product.sellingPrice)],
    ...(product.costPrice !== null
      ? [[tp("costPrice"), formatMoney(product.costPrice)] as [string, React.ReactNode]]
      : []),
    [tp("stock"), <StockCell key="stock" product={product} />],
    [tp("tax"), `${Number(product.taxRate)}%`],
  ];
  return (
    <SidePanel title={tp("title")} open onClose={onClose}>
      <ProductThumb url={product.imageUrl ?? null} name={product.name} size="lg" />
      <div className="mt-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-xl font-bold">{product.name}</p>
          {product.barcode ? <p className="mt-0.5 text-sm text-muted">{product.barcode}</p> : null}
        </div>
        <Badge variant={product.status === "ACTIVE" ? "success" : "neutral"}>
          {product.status === "ACTIVE" ? t("statusActive") : t("statusArchived")}
        </Badge>
      </div>
      {isLow(product) ? (
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{tp("lowWarning")}</p>
      ) : null}
      <dl className="mt-4 divide-y divide-line rounded-xl border border-line">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
            <dt className="text-muted">{label}</dt>
            <dd className="text-right font-medium text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex gap-2">
        {onEdit ? (
          <Button variant="secondary" className="flex-1" onClick={onEdit}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
            {tc("edit")}
          </Button>
        ) : null}
        <Link href={`/inventory/products/${product.id}`} className="flex-1">
          <Button className="w-full">
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            {tp("open")}
          </Button>
        </Link>
      </div>
    </SidePanel>
  );
}
