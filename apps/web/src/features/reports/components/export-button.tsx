"use client";

import { Download } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { useHasPermission } from "@/lib/permissions";
import { downloadCsv } from "../lib/csv";

/**
 * Downloads a report as CSV. Only shown to people with `reports.export`.
 * Every export is recorded in the activity log first; if that fails,
 * nothing is downloaded.
 */
export function ExportCsvButton({
  filename,
  headers,
  rows,
  disabled,
  report,
  filters,
}: {
  filename: string;
  headers: string[];
  rows: ReadonlyArray<ReadonlyArray<string>>;
  disabled?: boolean;
  /** Name recorded in the activity log; defaults to the file name. */
  report?: string;
  filters?: Record<string, string | undefined>;
}) {
  const t = useTranslations("reports");
  const tc = useTranslations("common");
  const { toast } = useToast();
  const canExport = useHasPermission("reports.export");
  const [pending, setPending] = React.useState(false);
  if (!canExport) return null;

  async function exportNow() {
    setPending(true);
    try {
      const cleanFilters = Object.fromEntries(
        Object.entries(filters ?? {}).filter((entry): entry is [string, string] => Boolean(entry[1])),
      );
      await api("/reports/exports", {
        method: "POST",
        body: JSON.stringify({
          report: report ?? filename.replace(/\.csv$/, ""),
          rowCount: rows.length,
          filters: cleanFilters,
        }),
      });
      downloadCsv(filename, headers, rows);
    } catch {
      toast({ title: tc("error"), variant: "error" });
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      disabled={disabled || pending || rows.length === 0}
      onClick={exportNow}
    >
      <Download className="h-4 w-4" aria-hidden="true" />
      {t("exportCsv")}
    </Button>
  );
}
