import { businessTemplateConfigSchema } from "@daljir/database";
import { Router, type Request, type Response } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { prisma } from "../../../lib/prisma.js";
import { sendData } from "../../../lib/response.js";
import { requireAuth } from "../../../middleware/auth.js";

async function listTemplates(_req: Request, res: Response) {
  const templates = await prisma.businessTemplate.findMany({
    orderBy: { name: "asc" },
    include: { versions: { where: { status: "PUBLISHED" }, orderBy: { version: "desc" }, take: 1 } },
  });
  return sendData(
    res,
    templates.flatMap((template) =>
      template.versions.map((version) => ({
        code: template.code,
        name: template.name,
        businessType: template.businessType,
        version: version.version,
        configuration: businessTemplateConfigSchema.parse(version.configuration),
      })),
    ),
  );
}

export const businessTemplatesRouter = Router();
businessTemplatesRouter.get("/", requireAuth, asyncHandler(listTemplates));
