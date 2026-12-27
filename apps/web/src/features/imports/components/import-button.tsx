"use client";

import type { PermissionKey } from "@daljir/types";
import { Upload } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useHasPermission } from "@/lib/permissions";
import type { ImportEntity } from "../api";

const PERMISSION: Record<ImportEntity, PermissionKey> = {
  products: "inventory.create",
  openingStock: "inventory.adjust",
  customers: "customers.create",
  suppliers: "purchases.create",
  categories: "inventory.create",
};

/** "Import" next to a list's add button; shown only to members who may import that list. */
export function ImportButton({ entity }: { entity: ImportEntity }) {
  const t = useTranslations("imports");
  const allowed = useHasPermission(PERMISSION[entity]);
  if (!allowed) return null;
  return (
    <Link
      href={`/imports?type=${entity}`}
      className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-line bg-paper px-4 text-sm font-semibold text-ink shadow-sm transition hover:border-brand/40 hover:bg-canvas"
    >
      <Upload className="h-4 w-4" aria-hidden />
      {entity === "openingStock" ? t("importOpeningStock") : t("import")}
    </Link>
  );
}
