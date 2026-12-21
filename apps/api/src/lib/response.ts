import type { ApiMeta } from "@daljir/types";
import type { Response } from "express";

/** Services count in `pageSize`/`totalPages`; the public contract is page, limit, total. */
function toApiMeta(meta: Record<string, unknown>): ApiMeta {
  const { pageSize, totalPages: _derived, ...rest } = meta;
  return pageSize === undefined ? rest : { ...rest, limit: Number(pageSize) };
}

export function sendData<T>(res: Response, data: T, status = 200, meta?: Record<string, unknown>) {
  return res.status(status).json({ success: true, data, ...(meta ? { meta: toApiMeta(meta) } : {}) });
}

export function sendError(res: Response, status: number, code: string, message: string, details?: unknown) {
  return res.status(status).json({
    success: false,
    error: { code, message, details },
  });
}
