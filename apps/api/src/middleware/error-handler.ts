import { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../lib/errors.js";
import { sendError } from "../lib/response.js";
import { env } from "../lib/env.js";
import { logger } from "../lib/logger.js";
import { businessNameTaken } from "../lib/business-name.js";

/** Maps well-understood infrastructure errors onto client errors; null means "genuinely unexpected". */
function knownError(err: unknown): AppError | null {
  // body-parser: malformed JSON, oversized payload, unsupported charset, ...
  if (err instanceof Error && "status" in err && "type" in err) {
    const status = Number((err as { status: unknown }).status);
    if (status >= 400 && status < 500) {
      return new AppError(status, status === 413 ? "PAYLOAD_TOO_LARGE" : "BAD_REQUEST", "Malformed request body");
    }
  }
  // An unknown enum value or an Invalid Date in a query-string filter.
  if (err instanceof Prisma.PrismaClientValidationError) {
    return new AppError(400, "BAD_REQUEST", "Invalid request parameters");
  }
  // An id that is not a UUID cannot belong to any record. The wording depends on the Prisma engine in use.
  if (err instanceof Error && /invalid input syntax for type uuid|Error creating UUID/.test(err.message)) {
    return new AppError(404, "NOT_FOUND", "Resource not found");
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case "P2002":
        // Two people creating the same business name at once: the unique index decides.
        if (JSON.stringify(err.meta ?? {}).includes("name_key")) return businessNameTaken();
        return new AppError(409, "CONFLICT", "A record with the same unique value already exists");
      case "P2003":
        return new AppError(409, "CONFLICT", "This record is still referenced by other records");
      case "P2025":
        return new AppError(404, "NOT_FOUND", "Resource not found");
      case "P2020":
        return new AppError(400, "BAD_REQUEST", "A numeric value is out of range");
      case "P2034":
        return new AppError(409, "CONFLICT", "The record was changed by someone else. Please try again.");
      default:
        return null;
    }
  }
  return null;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof ZodError) {
    return sendError(res, 400, "VALIDATION_ERROR", "Invalid request", err.flatten());
  }

  if (err instanceof AppError) {
    return sendError(res, err.status, err.code, err.message, err.details);
  }

  const message = err instanceof Error ? err.message : "Unexpected error";
  const known = knownError(err);
  // Logged in every environment: a 500 that leaves no trace in production
  // cannot be diagnosed. The path is logged without its query string, which
  // may hold names or phone numbers typed into a search box.
  logger[known ? "warn" : "error"]("Request failed", {
    method: req.method,
    path: req.originalUrl.split("?")[0],
    status: known?.status ?? 500,
    errorName: err instanceof Error ? err.name : typeof err,
    ...(known ? {} : { error: message, stack: err instanceof Error ? err.stack : undefined }),
  });
  if (known) {
    return sendError(res, known.status, known.code, known.message);
  }
  return sendError(res, 500, "INTERNAL_ERROR", env.NODE_ENV === "production" ? "Internal server error" : message);
}
