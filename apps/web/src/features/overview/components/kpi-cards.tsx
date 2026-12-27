"use client";

import type { OverviewKpi, OverviewModule } from "@daljir/types";
import {
  AlertTriangle,
  Banknote,
  BadgeCheck,
  Boxes,
  Building2,
  CalendarClock,
  CalendarOff,
  CircleDollarSign,
  ClipboardList,
  CreditCard,
  Download,
  FileText,
  Layers,
  type LucideIcon,
  Package,
  PackageX,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  Truck,
  Upload,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard, type StatCardDelta, type StatTone } from "@/components/ui/stat-card";
import { formatMoney, formatQuantity } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useModuleKpis } from "../hooks";

/** How each headline looks: icon, colour, and whether a rise is bad news. */
const LOOK: Record<string, { icon: LucideIcon; tone: StatTone; invert?: boolean }> = {
  sales: { icon: ShoppingCart, tone: "blue" },
  products: { icon: Package, tone: "blue" },
  inventoryValue: { icon: Layers, tone: "sky" },
  receivables: { icon: CreditCard, tone: "rose", invert: true },
  netProfit: { icon: TrendingUp, tone: "green" },
  grossProfit: { icon: TrendingUp, tone: "green" },
  lowStock: { icon: AlertTriangle, tone: "amber", invert: true },
  outOfStock: { icon: PackageX, tone: "rose", invert: true },
  stockQuantity: { icon: Boxes, tone: "blue" },
  expiringSoon: { icon: CalendarClock, tone: "amber", invert: true },
  orders: { icon: ClipboardList, tone: "violet" },
  invoices: { icon: FileText, tone: "sky" },
  returns: { icon: RotateCcw, tone: "rose", invert: true },
  buyers: { icon: Users, tone: "green" },
  purchases: { icon: ShoppingCart, tone: "blue" },
  purchaseOrders: { icon: Boxes, tone: "violet" },
  goodsReceipts: { icon: Truck, tone: "sky" },
  supplierPayments: { icon: Wallet, tone: "green" },
  customers: { icon: Users, tone: "blue" },
  activeCustomers: { icon: UserCheck, tone: "violet" },
  customerSales: { icon: ReceiptText, tone: "green" },
  employees: { icon: Users, tone: "blue" },
  activeEmployees: { icon: BadgeCheck, tone: "green" },
  onLeave: { icon: CalendarOff, tone: "amber" },
  roles: { icon: ShieldCheck, tone: "violet" },
  branches: { icon: Building2, tone: "sky" },
  income: { icon: CircleDollarSign, tone: "blue" },
  expenses: { icon: Upload, tone: "rose", invert: true },
  payables: { icon: Download, tone: "violet", invert: true },
  cash: { icon: Banknote, tone: "green" },
};

export function kpiDelta(kpi: OverviewKpi, noComparison: string): StatCardDelta | undefined {
  if (kpi.previous === null) return undefined;
  const now = Number(kpi.value);
  const before = Number(kpi.previous);
  if (before === 0) return now === 0 ? undefined : { value: noComparison, direction: "neutral" };
  const change = ((now - before) / Math.abs(before)) * 100;
  const rounded = Math.round(change * 10) / 10;
  return {
    value: `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}%`,
    direction: rounded > 0 ? "up" : rounded < 0 ? "down" : "neutral",
  };
}

export function formatKpi(kpi: OverviewKpi) {
  if (kpi.format === "money") return formatMoney(kpi.value);
  if (kpi.format === "quantity") return formatQuantity(kpi.value);
  return Number(kpi.value).toLocaleString();
}

export function KpiCard({ kpi }: { kpi: OverviewKpi }) {
  const t = useTranslations("overview");
  const look = LOOK[kpi.key] ?? { icon: Layers, tone: "slate" as StatTone };
  return (
    <StatCard
      label={t(`kpi.${kpi.key}`)}
      value={formatKpi(kpi)}
      icon={look.icon}
      tone={look.tone}
      invertDelta={look.invert}
      series={kpi.series}
      delta={kpiDelta(kpi, t("new"))}
    />
  );
}

/**
 * The headline row at the top of a module page. It stays out of the way:
 * while loading it shows placeholders, and if the figures cannot be loaded
 * (or the member may not see them) the row is simply left out.
 */
export function ModuleKpis({
  module,
  days = 30,
  className,
}: {
  module: OverviewModule;
  days?: number;
  className?: string;
}) {
  const kpis = useModuleKpis(module, days);
  if (kpis.isError) return null;
  const count = kpis.data?.length ?? 4;
  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3 sm:gap-4",
        count >= 6 ? "lg:grid-cols-3 2xl:grid-cols-6" : count === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4",
        className,
      )}
    >
      {kpis.isLoading
        ? Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-[124px] rounded-2xl" />)
        : (kpis.data ?? []).map((kpi) => <KpiCard key={kpi.key} kpi={kpi} />)}
    </div>
  );
}
