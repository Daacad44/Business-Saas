import type { AlertsSummary, DashboardOverview, OverviewKpi, OverviewModule } from "@daljir/types";
import { api, buildQuery } from "@/lib/api";

export const dashboard = (days: number) => api<DashboardOverview>(`/overview/dashboard${buildQuery({ days })}`);
export const kpis = (module: OverviewModule, days: number) =>
  api<OverviewKpi[]>(`/overview/kpis/${module}${buildQuery({ days })}`);
export const alerts = () => api<AlertsSummary>("/overview/alerts");
