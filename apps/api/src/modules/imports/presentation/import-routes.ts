import type { PermissionKey } from "@daljir/types";
import express, { Router, type Request } from "express";
import { z } from "zod";
import { clientIp } from "../../../lib/business-setup.js";
import { asyncHandler } from "../../../lib/async.js";
import { badRequest, forbidden } from "../../../lib/errors.js";
import { sendData } from "../../../lib/response.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requireTenant } from "../../../middleware/tenant.js";
import { MAX_BYTES } from "../application/read-file.js";
import { buildTemplate } from "../application/template.js";
import { assertCanImport, commitImport, getImport, listImports, previewImport } from "../application/import-service.js";
import { DEFINITIONS } from "../domain/definitions.js";
import { IMPORT_ENTITIES, type ImportEntity } from "../domain/types.js";

/** Mounted at /api/v1/imports. */
export const importsRouter = Router();
importsRouter.use(requireAuth, requireTenant);

const entitySchema = z.enum(IMPORT_ENTITIES);
const templateQuery = z.object({
  format: z.enum(["xlsx", "csv"]).default("xlsx"),
  locale: z.enum(["en", "so"]).default("so"),
});
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

function viewer(req: Request) {
  if (!req.tenant || !req.auth) throw forbidden();
  return {
    businessId: req.tenant.businessId,
    userId: req.auth.userId,
    permissions: new Set<PermissionKey>(req.tenant.permissions),
    warehouseIds: req.tenant.scope?.warehouseIds,
    ipAddress: clientIp(req.ip),
  };
}

importsRouter.get(
  "/entities",
  asyncHandler(async (req, res) => {
    const current = viewer(req);
    return sendData(
      res,
      IMPORT_ENTITIES.map((entity) => ({
        entity,
        allowed: current.permissions.has(DEFINITIONS[entity].permission),
        columns: DEFINITIONS[entity].columns.map((column) => ({
          key: column.key,
          required: Boolean(column.required),
          kind: column.kind,
        })),
      })),
    );
  }),
);

importsRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const { page, pageSize } = pageQuery.parse(req.query);
    const { rows, total } = await listImports(viewer(req), page, pageSize);
    return sendData(res, rows, 200, { page, limit: pageSize, total });
  }),
);

importsRouter.get(
  "/:entity/template",
  asyncHandler(async (req, res) => {
    const entity = entitySchema.parse(req.params.entity);
    const current = viewer(req);
    assertCanImport(current, entity);
    const { format, locale } = templateQuery.parse(req.query);
    const file = await buildTemplate(current.businessId, entity, format, locale);
    const name = `daljir-one-${entity}-template.${format}`;
    res.setHeader(
      "Content-Type",
      format === "xlsx"
        ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        : "text/csv; charset=utf-8",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Cache-Control", "no-store");
    return res.send(file);
  }),
);

importsRouter.post(
  "/:entity/preview",
  express.raw({ type: () => true, limit: MAX_BYTES }),
  asyncHandler(async (req, res) => {
    const entity: ImportEntity = entitySchema.parse(req.params.entity);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest("Upload an Excel (.xlsx) or CSV file");
    const header = req.get("X-File-Name");
    let fileName = `${entity}.xlsx`;
    try {
      if (header) fileName = decodeURIComponent(header);
    } catch {
      fileName = header ?? fileName;
    }
    return sendData(res, await previewImport(viewer(req), entity, fileName, req.body), 201);
  }),
);

importsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => sendData(res, await getImport(viewer(req), z.string().uuid().parse(req.params.id)))),
);

importsRouter.post(
  "/:id/commit",
  idempotent,
  asyncHandler(async (req, res) =>
    sendData(res, await commitImport(viewer(req), z.string().uuid().parse(req.params.id))),
  ),
);
