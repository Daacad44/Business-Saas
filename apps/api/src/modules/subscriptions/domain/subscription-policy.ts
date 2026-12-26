import type { SubscriptionStatus } from "@daljir/types";

export type SubscriptionFacts = {
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  graceEndsAt: Date | null;
};

/** ACTIVE: full use. GRACE: full use with a warning. READ_ONLY: data stays visible, nothing can be changed. */
export type SubscriptionAccess = "ACTIVE" | "GRACE" | "READ_ONLY";

/**
 * Decided from the dates at the moment of the request, so an unpaid tenant
 * does not stay active because a nightly job failed to run. Data is never
 * hidden from its owner because of a payment problem.
 */
export function subscriptionAccess(facts: SubscriptionFacts, now: Date): SubscriptionAccess {
  if (facts.status === "EXPIRED") return "READ_ONLY";
  const paidUntil = facts.status === "TRIALING" ? facts.trialEndsAt : facts.currentPeriodEnd;
  if (facts.status === "CANCELLED") return paidUntil && paidUntil > now ? "ACTIVE" : "READ_ONLY";
  if (!paidUntil || paidUntil > now) return facts.status === "PAST_DUE" ? "GRACE" : "ACTIVE";
  return facts.graceEndsAt && facts.graceEndsAt > now ? "GRACE" : "READ_ONLY";
}

export const LIMITED_RESOURCES = {
  users: "maxUsers",
  branches: "maxBranches",
  warehouses: "maxWarehouses",
  products: "maxProducts",
} as const;
export type LimitedResource = keyof typeof LIMITED_RESOURCES;

/**
 * Plans an owner may pick for themselves when setting up a business: free
 * plans, or paid plans that start with a trial. Anything else is switched
 * on by the platform team once paid for.
 */
export function selfServicePlan(plan: { isActive: boolean; monthlyPrice: { isZero(): boolean }; trialDays: number }) {
  return plan.isActive && (plan.monthlyPrice.isZero() || plan.trialDays > 0);
}
