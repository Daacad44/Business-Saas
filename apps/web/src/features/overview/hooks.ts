import type { OverviewModule } from "@daljir/types";
import { useQuery } from "@tanstack/react-query";
import * as overviewApi from "./api";

export const useDashboardOverview = (days: number) =>
  useQuery({
    queryKey: ["overview", "dashboard", days],
    queryFn: () => overviewApi.dashboard(days),
    placeholderData: (previous) => previous,
  });

export const useModuleKpis = (module: OverviewModule, days = 30, enabled = true) =>
  useQuery({
    queryKey: ["overview", "kpis", module, days],
    queryFn: () => overviewApi.kpis(module, days),
    enabled,
    staleTime: 30_000,
  });

/** The bell: refreshed every two minutes while the app is open. */
export const useAlerts = (enabled: boolean) =>
  useQuery({
    queryKey: ["overview", "alerts"],
    queryFn: overviewApi.alerts,
    enabled,
    refetchInterval: 120_000,
    staleTime: 60_000,
  });
