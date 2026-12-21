export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface RawApiResponse<T> {
  data: T;
  error: { code: string; message: string; details?: unknown } | null;
  meta?: Record<string, unknown>;
}

/** Endpoints where a 401 means "wrong credentials" or "really signed out", so refreshing makes no sense. */
const NO_REFRESH = new Set(["/auth/login", "/auth/register", "/auth/logout", "/auth/refresh"]);

let refreshInFlight: Promise<boolean> | null = null;

async function postRefresh(): Promise<boolean> {
  try {
    const res = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "include" });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * The access cookie lives 15 minutes; the refresh cookie lives for days. This
 * exchanges the second for a new first, so nobody is thrown out mid-sale.
 *
 * A refresh token works once. Parallel requests in this tab share one call,
 * and the Web Lock makes other tabs wait their turn instead of spending the
 * same token at the same moment.
 */
function refreshSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;
  const run = async () => {
    if (typeof navigator !== "undefined" && navigator.locks) {
      return await navigator.locks.request("daljir-session-refresh", postRefresh);
    }
    return postRefresh();
  };
  const current = run().finally(() => {
    refreshInFlight = null;
  });
  refreshInFlight = current;
  return current;
}

async function request<T>(path: string, init?: RequestInit): Promise<RawApiResponse<T>> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const send = () => fetch(`/api/v1${path}`, { ...init, credentials: "include", headers });

  let res = await send();
  if (res.status === 401 && !NO_REFRESH.has(path) && (await refreshSession())) {
    // A 401 is raised before any handler runs, so repeating a POST is safe here.
    res = await send();
  }

  // A proxy answers with HTML while the API restarts; do not let that surface as a JSON syntax error.
  const json = (await res.json().catch(() => null)) as RawApiResponse<T> | null;
  if (!json) {
    throw new ApiError("SERVICE_UNAVAILABLE", "The server is not responding. Please try again.", res.status);
  }

  if (!res.ok || json.error) {
    throw new ApiError(
      json.error?.code ?? "REQUEST_FAILED",
      json.error?.message ?? "Request failed",
      res.status,
      json.error?.details,
    );
  }

  return json;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const json = await request<T>(path, init);
  return json.data;
}

/**
 * Like `api`, but also returns the response's `meta` (e.g. pagination
 * totals) instead of discarding it. Use for any list endpoint that needs
 * page/pageSize/total/totalPages.
 */
export async function apiPaginated<T>(
  path: string,
  init?: RequestInit,
): Promise<{ data: T; meta: PaginationMeta }> {
  const json = await request<T>(path, init);
  const meta = (json.meta ?? {}) as Partial<PaginationMeta>;
  return {
    data: json.data,
    meta: {
      page: meta.page ?? 1,
      pageSize: meta.pageSize ?? 20,
      total: meta.total ?? 0,
      totalPages: meta.totalPages ?? 1,
    },
  };
}

/**
 * Like `apiPaginated`, but keeps extra meta keys (e.g. payables
 * `totalOutstanding`) instead of discarding them.
 */
export async function apiWithMeta<T, M extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  init?: RequestInit,
): Promise<{ data: T; meta: PaginationMeta & M }> {
  const json = await request<T>(path, init);
  const meta = (json.meta ?? {}) as Partial<PaginationMeta> & M;
  return {
    data: json.data,
    meta: {
      ...meta,
      page: meta.page ?? 1,
      pageSize: meta.pageSize ?? 20,
      total: meta.total ?? 0,
      totalPages: meta.totalPages ?? 1,
    },
  };
}

export function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  return qs ? `?${qs}` : "";
}
