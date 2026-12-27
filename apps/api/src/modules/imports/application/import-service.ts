import type { Prisma } from "@daljir/database";
import { AppError, forbidden, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import { DEFINITIONS } from "../domain/definitions.js";
import type { ImportEntity, ImportIssue, RawRow } from "../domain/types.js";
import { commitRows } from "./commit.js";
import { readRows } from "./read-file.js";
import { checkImport, type Checked, type Viewer } from "./validate.js";

/** A checked file can be imported for a day; after that, upload it again so it is checked against today's data. */
const JOB_TTL_MS = 24 * 60 * 60 * 1000;
/** Problems sent to the screen; the full list stays on the job. */
const ISSUES_SHOWN = 500;

type JobRow = Prisma.ImportJobGetPayload<object>;

function serializeJob(job: JobRow, preview?: Checked) {
  const errors = job.errors as ImportIssue[];
  const warnings = job.warnings as ImportIssue[];
  return {
    id: job.id,
    entity: job.entity as ImportEntity,
    fileName: job.fileName,
    status: job.status,
    totalRows: job.totalRows,
    validRows: job.validRows,
    errorCount: errors.length,
    warningCount: warnings.length,
    errors: errors.slice(0, ISSUES_SHOWN),
    warnings: warnings.slice(0, ISSUES_SHOWN),
    result: job.result,
    lastError: job.lastError,
    createdAt: job.createdAt.toISOString(),
    importedAt: job.importedAt?.toISOString() ?? null,
    expiresAt: new Date(job.createdAt.getTime() + JOB_TTL_MS).toISOString(),
    /** The first rows as they will be saved, for a look before importing. */
    preview: preview
      ? preview.rows.slice(0, 50).map((row) => ({
          row: row.row,
          ok: row.ok,
          values: Object.fromEntries(
            DEFINITIONS[job.entity as ImportEntity].columns.map((column) => {
              const value = row.values[column.key];
              return [column.key, value === null || value === undefined ? null : String(value)];
            }),
          ),
        }))
      : undefined,
  };
}

export function assertCanImport(viewer: Viewer, entity: ImportEntity) {
  if (!viewer.permissions.has(DEFINITIONS[entity].permission)) throw forbidden();
}

/** Reads and checks an uploaded file. Nothing is created; the result is kept so it can be imported. */
export async function previewImport(
  viewer: Viewer & { userId: string },
  entity: ImportEntity,
  fileName: string,
  file: Buffer,
) {
  assertCanImport(viewer, entity);
  const { rows, issues, warnings: fileWarnings } = await readRows(DEFINITIONS[entity], file);
  const checked = await checkImport(entity, viewer, rows, issues);
  const warnings = [...fileWarnings, ...checked.warnings];
  const job = await prisma.importJob.create({
    data: {
      businessId: viewer.businessId,
      entity,
      fileName: fileName.slice(0, 255),
      status: checked.errors.length ? "INVALID" : "VALIDATED",
      totalRows: rows.length,
      validRows: checked.rows.filter((row) => row.ok).length,
      rows: rows as unknown as Prisma.InputJsonValue,
      errors: checked.errors as unknown as Prisma.InputJsonValue,
      warnings: warnings as unknown as Prisma.InputJsonValue,
      createdById: viewer.userId,
    },
  });
  return serializeJob(job, checked);
}

export async function getImport(viewer: Viewer, id: string) {
  const job = await prisma.importJob.findFirst({ where: { id, businessId: viewer.businessId } });
  if (!job) throw notFound("Import not found");
  assertCanImport(viewer, job.entity as ImportEntity);
  return serializeJob(job);
}

export async function listImports(viewer: Viewer, page: number, pageSize: number) {
  const entities = (Object.keys(DEFINITIONS) as ImportEntity[]).filter((entity) =>
    viewer.permissions.has(DEFINITIONS[entity].permission),
  );
  const where = { businessId: viewer.businessId, entity: { in: entities } };
  const [rows, total] = await Promise.all([
    prisma.importJob.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.importJob.count({ where }),
  ]);
  return { rows: rows.map((job) => serializeJob(job)), total };
}

/**
 * Imports a checked file. Every row is checked again against today's data
 * first; if anything is now wrong, nothing is written and the new problems
 * are returned. The job is claimed once, so a double press imports once.
 */
export async function commitImport(viewer: Viewer & { userId: string; ipAddress: string | null }, id: string) {
  const job = await prisma.importJob.findFirst({ where: { id, businessId: viewer.businessId } });
  if (!job) throw notFound("Import not found");
  const entity = job.entity as ImportEntity;
  assertCanImport(viewer, entity);
  if (job.status === "IMPORTED") return serializeJob(job);
  if (job.status === "INVALID")
    throw new AppError(409, "IMPORT_HAS_ERRORS", "Fix the problems in the file and upload it again");
  if (Date.now() - job.createdAt.getTime() > JOB_TTL_MS) {
    throw new AppError(409, "IMPORT_EXPIRED", "This check is more than a day old. Upload the file again");
  }
  const claimed = await prisma.importJob.updateMany({
    where: { id, status: "VALIDATED" },
    data: { status: "IMPORTING" },
  });
  if (!claimed.count) throw new AppError(409, "IMPORT_IN_PROGRESS", "This import is already running");

  try {
    const checked = await checkImport(entity, viewer, job.rows as unknown as RawRow[]);
    if (checked.errors.length) {
      const updated = await prisma.importJob.update({
        where: { id },
        data: {
          status: "INVALID",
          errors: checked.errors as unknown as Prisma.InputJsonValue,
          validRows: checked.rows.filter((row) => row.ok).length,
        },
      });
      return serializeJob(updated, checked);
    }
    const result = await prisma.$transaction(
      (tx) =>
        commitRows(
          tx,
          entity,
          {
            businessId: viewer.businessId,
            userId: viewer.userId,
            ipAddress: viewer.ipAddress,
            jobId: id,
            fileName: job.fileName,
          },
          checked,
        ),
      { timeout: 120_000, maxWait: 10_000 },
    );
    const updated = await prisma.importJob.update({
      where: { id },
      data: {
        status: "IMPORTED",
        importedAt: new Date(),
        result: result as unknown as Prisma.InputJsonValue,
        lastError: null,
      },
    });
    return serializeJob(updated);
  } catch (error) {
    // Nothing was written: the transaction rolled back. Let the person try again.
    await prisma.importJob.update({
      where: { id },
      data: { status: "VALIDATED", lastError: error instanceof Error ? error.message.slice(0, 500) : "Import failed" },
    });
    throw error;
  }
}
