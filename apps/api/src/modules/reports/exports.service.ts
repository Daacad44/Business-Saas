import { reportExportSchema } from "@daljir/validation";
import type { Request, Response } from "express";
import { writeAudit } from "../../lib/audit.js";
import { clientIp } from "../../lib/business-setup.js";
import { sendData } from "../../lib/response.js";
import { assertTenant } from "./lib/tenant.js";

/**
 * Records that someone exported a report. The file is built in the browser
 * from data the person can already see; this entry is the audit trail of who
 * took what out of the system, and when.
 */
export async function recordExport(req: Request, res: Response) {
  const { tenant, auth } = assertTenant(req);
  const input = reportExportSchema.parse(req.body);
  await writeAudit({
    businessId: tenant.businessId,
    userId: auth.userId,
    action: "report.export",
    entityType: "Report",
    entityId: null,
    metadata: { report: input.report, rowCount: input.rowCount, filters: input.filters },
    ipAddress: clientIp(req.ip),
  });
  return sendData(res, { recorded: true }, 201);
}
