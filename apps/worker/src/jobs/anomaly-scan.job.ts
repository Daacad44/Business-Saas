import { scanAnomalies } from "@daljir/database";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";

/** Looks for unusual activity in every active business. Re-running adds nothing twice. */
export async function runAnomalyScan(options: { businessIds?: string[] } = {}) {
  const businesses = await prisma.business.findMany({
    where: { status: "ACTIVE", ...(options.businessIds ? { id: { in: options.businessIds } } : {}) },
    select: { id: true },
  });
  let created = 0;
  for (const business of businesses) {
    try {
      created += (await scanAnomalies(prisma, business.id, { lookbackDays: 2 })).created;
    } catch (error) {
      logger.error("Anomaly scan failed", {
        businessId: business.id,
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
  }
  if (created) logger.info("Anomaly scan finished", { businesses: businesses.length, created });
  return { businesses: businesses.length, created };
}
