import {
  Car,
  Factory,
  HardHat,
  LayoutGrid,
  type LucideIcon,
  Monitor,
  Package,
  Plus,
  Shirt,
  ShoppingCart,
  Sprout,
  Store,
  UtensilsCrossed,
} from "lucide-react";

/** The business types offered at setup, in the order of the approved screen. */
export const BUSINESS_TYPES = [
  { value: "RETAIL", icon: ShoppingCart, tone: "text-brand" },
  { value: "SUPERMARKET", icon: Store, tone: "text-ink" },
  { value: "PHARMACY", icon: Plus, tone: "text-brand" },
  { value: "RESTAURANT", icon: UtensilsCrossed, tone: "text-ink" },
  { value: "CLOTHING", icon: Shirt, tone: "text-brand" },
  { value: "ELECTRONICS", icon: Monitor, tone: "text-ink" },
  { value: "HARDWARE", icon: HardHat, tone: "text-ink" },
  { value: "AUTO_PARTS", icon: Car, tone: "text-ink" },
  { value: "MANUFACTURING", icon: Factory, tone: "text-ink" },
  { value: "AGRICULTURE", icon: Sprout, tone: "text-emerald-600" },
  { value: "WHOLESALE", icon: Package, tone: "text-ink" },
  { value: "OTHER", icon: LayoutGrid, tone: "text-ink" },
] as const satisfies ReadonlyArray<{ value: string; icon: LucideIcon; tone: string }>;

export type BusinessTypeValue = (typeof BUSINESS_TYPES)[number]["value"];

export const CURRENCIES = ["USD", "SOS", "KES", "ETB", "DJF", "UGX", "TZS", "AED", "EUR", "GBP"] as const;
export const TIMEZONES = [
  "Africa/Mogadishu",
  "Africa/Nairobi",
  "Africa/Addis_Ababa",
  "Africa/Djibouti",
  "Africa/Kampala",
  "Africa/Dar_es_Salaam",
  "Asia/Dubai",
  "Europe/London",
  "UTC",
] as const;
