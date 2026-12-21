import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { NextFunction, Request, Response } from "express";
import { AppError, badRequest, conflict } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";

/**
 * Safe retries for requests that move money or stock (blueprint 14.3).
 *
 * The client sends one `Idempotency-Key` per user action and repeats the same
 * key when it retries. The first request claims the key; its successful
 * response is stored and replayed to every repeat, so a lost connection or a
 * double click can never create a second sale or payment.
 *
 * If this process dies between committing the work and storing the response,
 * the key stays claimed and repeats get 409. Reporting "unknown, please check"
 * is right there; running the operation again would not be.
 */
export async function idempotent(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const key = req.get("idempotency-key");
    if (!key || !req.tenant || !req.auth) {
      next();
      return;
    }
    if (!/^[\w-]{8,100}$/.test(key)) {
      throw badRequest("Idempotency-Key must be 8-100 letters, digits, dashes or underscores");
    }
    const businessId = req.tenant.businessId;
    const requestHash = createHash("sha256")
      .update(`${req.auth.userId}\n${req.method}\n${req.originalUrl}\n${JSON.stringify(req.body ?? null)}`)
      .digest("hex");

    try {
      await prisma.idempotencyKey.create({ data: { businessId, userId: req.auth.userId, key, requestHash } });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      const stored = await prisma.idempotencyKey.findUnique({ where: { businessId_key: { businessId, key } } });
      if (!stored || stored.statusCode === null) {
        throw conflict("This request is already being processed. Check the result before trying again.");
      }
      if (stored.requestHash !== requestHash) {
        throw new AppError(422, "IDEMPOTENCY_KEY_REUSED", "This Idempotency-Key was used for a different request");
      }
      res.setHeader("Idempotency-Replayed", "true");
      res.status(stored.statusCode).json(stored.responseBody);
      return;
    }

    const send = res.json.bind(res);
    res.json = (body: unknown) => {
      const where = { businessId_key: { businessId, key } };
      const settle = async () => {
        try {
          if (res.statusCode < 300) {
            await prisma.idempotencyKey.update({
              where,
              data: {
                statusCode: res.statusCode,
                responseBody: JSON.parse(JSON.stringify(body)) as Prisma.InputJsonValue,
              },
            });
          } else {
            // Nothing was committed; let the user correct the input and retry.
            await prisma.idempotencyKey.delete({ where });
          }
        } catch (error) {
          logger.error("Could not store an idempotent response", {
            error: error instanceof Error ? error.message : "unknown error",
          });
        }
        send(body);
      };
      void settle();
      return res;
    };
    next();
  } catch (error) {
    next(error);
  }
}
