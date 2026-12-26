import type { SessionPayload } from "@daljir/types";
import { api } from "@/lib/api";

export type PlanOption = {
  code: string;
  name: string;
  description: string | null;
  monthlyPrice: string;
  currency: string;
  trialDays: number;
  limits: { users: number | null; branches: number | null; warehouses: number | null; products: number | null };
  features: string[];
  selfService: boolean;
};

export type TemplateOption = {
  code: string;
  name: string;
  businessType: string;
  configuration: {
    modules: string[];
    categories: string[];
    units: Array<{ name: string; symbol: string }>;
    tracking: { batch: boolean; expiry: boolean; serial: boolean };
  };
};

export type NewBusiness = {
  name: string;
  type: string;
  phone?: string;
  email?: string;
  currency: string;
  timezone: string;
  locale: "en" | "so";
  planCode?: string;
  branch: { name: string; code: string; address?: string; phone?: string };
  warehouse: { name: string; code: string };
};

export const listPlans = () => api<PlanOption[]>("/subscriptions/plans");
export const listTemplates = () => api<TemplateOption[]>("/business-templates");
export const createBusiness = (body: NewBusiness) =>
  api<{ session: SessionPayload }>("/businesses", { method: "POST", body: JSON.stringify(body) });
