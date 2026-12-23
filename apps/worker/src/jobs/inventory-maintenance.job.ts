import { expireReservations, runInventoryReconciliation } from "@daljir/database";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";

/** Gives back stock held by reservations past their expiry. Idempotent. */
export async function runReservationExpiry(now = new Date()) {
  const result = await expireReservations(prisma, now);
  if (result.expired > 0) logger.info("Expired inventory reservations", result);
  return result;
}

/**
 * Nightly check that every stock projection agrees with the ledger, for
 * every active business. It only records what it finds; it never changes
 * stock. A mismatch is logged as an error so monitoring picks it up.
 */
export async function runNightlyReconciliation() {
  const businesses = await prisma.business.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
  let mismatched = 0;
  for (const business of businesses) {
    try {
      const run = await runInventoryReconciliation(prisma, { businessId: business.id });
      if (run.status === "MISMATCH") {
        mismatched += 1;
        logger.error("Inventory does not reconcile", {
          businessId: business.id,
          runId: run.id,
          issues: run.issueCount,
        });
      }
    } catch (error) {
      logger.error("Inventory reconciliation failed", {
        businessId: business.id,
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
  }
  return { businesses: businesses.length, mismatched };
}
