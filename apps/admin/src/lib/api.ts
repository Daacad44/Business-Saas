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

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  error?: { code: string; message: string; details?: unknown };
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

const pendingKeys = new Map<string, string>();

function newKey(): string {
  // randomUUID exists only on https and localhost.
  return typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function request<T>(path: string, init?: RequestInit): Promise<ApiEnvelope<T>> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  // One key per user action: kept while the outcome is unknown, so pressing
  // "Save" again after a lost connection repeats the request instead of the sale.
  const action = init?.method === "POST" && !path.startsWith("/auth/") ? `${path}\n${String(init.body ?? "")}` : null;
  if (action) {
    const key = pendingKeys.get(action) ?? newKey();
    pendingKeys.set(action, key);
    headers.set("Idempotency-Key", key);
  }

  const send = () => fetch(`/api/v1${path}`, { ...init, credentials: "include", headers });

  let res = await send();
  if (res.status === 401 && !NO_REFRESH.has(path) && (await refreshSession())) {
    // A 401 is raised before any handler runs, so repeating a POST is safe here.
    res = await send();
  }

  // A proxy answers with HTML while the API restarts; do not let that surface as a JSON syntax error.
  const json = (await res.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!json) {
    throw new ApiError("SERVICE_UNAVAILABLE", "The server is not responding. Please try again.", res.status);
  }

  if (!res.ok || !json.success) {
    throw new ApiError(
      json.error?.code ?? "REQUEST_FAILED",
      json.error?.message ?? "Request failed",
      res.status,
      json.error?.details,
    );
  }

  if (action) pendingKeys.delete(action);
  return json;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const json = await request<T>(path, init);
  return json.data;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

export async function apiPaginated<T>(path: string, init?: RequestInit): Promise<PaginatedResult<T>> {
  const json = await request<T[]>(path, init);
  const page = Number(json.meta?.page ?? 1);
  const pageSize = Number(json.meta?.limit ?? json.data.length);
  const total = Number(json.meta?.total ?? json.data.length);
  return {
    items: json.data,
    meta: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / Math.max(1, pageSize))) },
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
