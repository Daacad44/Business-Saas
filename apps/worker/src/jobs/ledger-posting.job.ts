import { postPendingDocuments } from "@daljir/database";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";

/**
 * Posts sales, payments, purchases, expenses and stock changes to the
 * general ledger for every active business. Each document is posted once
 * (its source key is unique), so running this again is safe.
 */
export async function runLedgerPosting(options: { businessIds?: string[] } = {}) {
  const businesses = await prisma.business.findMany({
    where: { status: "ACTIVE", ...(options.businessIds ? { id: { in: options.businessIds } } : {}) },
    select: { id: true },
  });
  let posted = 0;
  let reversed = 0;
  let failed = 0;
  for (const business of businesses) {
    try {
      const result = await postPendingDocuments(prisma, { businessId: business.id });
      posted += result.posted;
      reversed += result.reversed;
      failed += result.failed.length;
      for (const failure of result.failed) {
        logger.error("Could not post a document to the ledger", { businessId: business.id, ...failure });
      }
    } catch (error) {
      failed += 1;
      logger.error("Ledger posting failed", {
        businessId: business.id,
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
  }
  if (posted || reversed || failed) logger.info("Ledger posting finished", { posted, reversed, failed });
  return { businesses: businesses.length, posted, reversed, failed };
}
