import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { AccessScope } from "./access-scope.js";

/** `scope` is filled in once the tenant is known (see requireTenant). */
type RequestContext = {
  correlationId: string;
  userAgent: string | null;
  scope?: AccessScope;
  /** Set when the request came in with an external API key. */
  apiKeyId?: string;
};

const storage = new AsyncLocalStorage<RequestContext>();

/** The current request's correlation id and user agent; undefined outside a request (scripts, tests). */
export function requestContext(): RequestContext | undefined {
  return storage.getStore();
}

/**
 * Gives every request an id that appears in the response header, in every log
 * line and in the audit log. A caller's own id is kept only if it is harmless
 * to write to a log.
 */
export function correlation(req: Request, res: Response, next: NextFunction): void {
  const supplied = req.get("x-correlation-id");
  const correlationId = supplied && /^[\w-]{8,64}$/.test(supplied) ? supplied : randomUUID();
  res.setHeader("X-Correlation-Id", correlationId);
  storage.run({ correlationId, userAgent: req.get("user-agent")?.slice(0, 300) ?? null }, next);
}
