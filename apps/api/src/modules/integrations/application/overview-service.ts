import type { IntegrationOverview, PaymentRequestStatus } from "@daljir/types";
import { prisma } from "../../../lib/prisma.js";
import type { IntegrationActor } from "./accounts-service.js";

const STATUSES: PaymentRequestStatus[] = ["PENDING", "PROCESSING", "SUCCEEDED", "FAILED", "UNKNOWN", "CANCELLED"];

/** The last 7 days of integration traffic, for the overview page. */
export async function overview(actor: IntegrationActor): Promise<IntegrationOverview> {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [requests, deliveries, keys] = await Promise.all([
    prisma.paymentRequest.groupBy({
      by: ["status"],
      where: { businessId: actor.businessId, createdAt: { gte: since } },
      _count: true,
    }),
    prisma.webhookDelivery.groupBy({
      by: ["status"],
      where: { businessId: actor.businessId, createdAt: { gte: since } },
      _count: true,
    }),
    prisma.apiKey.aggregate({ where: { businessId: actor.businessId }, _sum: { requestCount: true } }),
  ]);
  const count = (status: string) => deliveries.find((row) => row.status === status)?._count ?? 0;
  return {
    paymentRequests: Object.fromEntries(
      STATUSES.map((status) => [status, requests.find((row) => row.status === status)?._count ?? 0]),
    ) as Record<PaymentRequestStatus, number>,
    webhookDeliveries: {
      succeeded: count("SUCCEEDED"),
      failed: count("FAILED"),
      dead: count("DEAD"),
      pending: count("PENDING"),
    },
    apiRequests: keys._sum.requestCount ?? 0,
    since: since.toISOString(),
  };
}
