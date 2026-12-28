import type { Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * The form of a business name that must be unique (ADR-0015): lower case, outer spaces
 * removed, inner runs of spaces made one. Matches the database's daljir_business_name_key().
 */
export function businessNameKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function businessNameTaken() {
  return new AppError(409, "BUSINESS_NAME_TAKEN", "A business with this name already exists. Choose another name.");
}

/** Whether a name is free, ignoring the business itself when it is being renamed. */
export async function isBusinessNameFree(db: Db, name: string, exceptBusinessId?: string): Promise<boolean> {
  const existing = await db.business.findUnique({ where: { nameKey: businessNameKey(name) }, select: { id: true } });
  return !existing || existing.id === exceptBusinessId;
}

/** Friendly 409 before writing; the unique index still decides if two requests race. */
export async function assertBusinessNameFree(db: Db, name: string, exceptBusinessId?: string): Promise<void> {
  if (!(await isBusinessNameFree(db, name, exceptBusinessId))) throw businessNameTaken();
}
