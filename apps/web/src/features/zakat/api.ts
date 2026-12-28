import type { ZakatCalculationSummary, ZakatChoices, ZakatFigures, ZakatResult } from "@daljir/types";
import { api } from "@/lib/api";

export type ZakatFiguresResponse = ZakatFigures & { asOf: string; currency: string; doubtfulAfterDays: number };

export const zakatKeys = {
  figures: ["zakat", "figures"] as const,
  calculations: ["zakat", "calculations"] as const,
  preview: (choices: ZakatChoices) => ["zakat", "preview", choices] as const,
};

export const getZakatFigures = () => api<ZakatFiguresResponse>("/zakat/figures");
export const previewZakat = (choices: ZakatChoices) =>
  api<{ figures: ZakatFigures; result: ZakatResult }>("/zakat/preview", {
    method: "POST",
    body: JSON.stringify(choices),
  });
export const listZakat = () => api<ZakatCalculationSummary[]>("/zakat/calculations");
export const saveZakat = (body: ZakatChoices & { notes?: string }) =>
  api<ZakatCalculationSummary>("/zakat/calculations", { method: "POST", body: JSON.stringify(body) });
export const markZakatPaid = (id: string, body: { amount: number; paidAt?: string }) =>
  api<ZakatCalculationSummary>(`/zakat/calculations/${id}/paid`, { method: "POST", body: JSON.stringify(body) });
