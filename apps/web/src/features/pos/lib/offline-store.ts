import type { PosCatalog, ReceiptSnapshot } from "@daljir/types";
import type { OfflineTransaction } from "../api";

/**
 * Blueprint 18.1: the till keeps working without a connection. Sales made
 * offline wait here (IndexedDB, so they survive a reload or a crash) until
 * they are synced; the product catalogue is cached next to them.
 *
 * Each queued sale has its own clientTransactionId, so sending it twice can
 * never record it twice.
 */

const DB_NAME = "daljir-pos";
const DB_VERSION = 1;
const QUEUE = "queue";
const CATALOG = "catalog";

export type QueuedSale = {
  clientTransactionId: string;
  /** Which business and user queued it: never sent under another account. */
  businessId: string;
  userId: string;
  transaction: OfflineTransaction;
  receipt: ReceiptSnapshot;
  attempts: number;
  lastError: string | null;
  /** Not sent again before this time (ISO), so a refused or failing sale backs off. */
  nextAttemptAt?: string | null;
};

/** Wait before trying a sale again: 15s, 30s, 1m, 2m… up to 10 minutes. */
export function syncBackoffMs(attempts: number) {
  return Math.min(15_000 * 2 ** Math.max(0, attempts - 1), 10 * 60_000);
}

/** A sale is due when it has never failed or its wait is over. */
export function isDue(sale: Pick<QueuedSale, "nextAttemptAt">, now = Date.now()) {
  return !sale.nextAttemptAt || Date.parse(sale.nextAttemptAt) <= now;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser cannot store sales offline"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(QUEUE)) db.createObjectStore(QUEUE, { keyPath: "clientTransactionId" });
      if (!db.objectStoreNames.contains(CATALOG)) db.createObjectStore(CATALOG, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open offline storage"));
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = work(tx.objectStore(store));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error ?? new Error("Offline storage failed"));
      tx.onabort = () => reject(tx.error ?? new Error("Offline storage failed"));
    });
  } finally {
    db.close();
  }
}

export function enqueueSale(sale: QueuedSale) {
  return run(QUEUE, "readwrite", (store) => store.put(sale));
}

export async function queuedSales(businessId: string, userId: string): Promise<QueuedSale[]> {
  const all = await run<QueuedSale[]>(QUEUE, "readonly", (store) => store.getAll() as IDBRequest<QueuedSale[]>);
  return all
    .filter((sale) => sale.businessId === businessId && sale.userId === userId)
    .sort((a, b) => a.transaction.clientCreatedAt.localeCompare(b.transaction.clientCreatedAt));
}

export function removeQueuedSale(clientTransactionId: string) {
  return run(QUEUE, "readwrite", (store) => store.delete(clientTransactionId));
}

export function markAttempt(sale: QueuedSale, error: string, now = Date.now()) {
  const attempts = sale.attempts + 1;
  return enqueueSale({
    ...sale,
    attempts,
    lastError: error,
    nextAttemptAt: new Date(now + syncBackoffMs(attempts)).toISOString(),
  });
}

export function cacheCatalog(businessId: string, catalog: PosCatalog) {
  return run(CATALOG, "readwrite", (store) => store.put({ key: `${businessId}:${catalog.terminalId}`, catalog }));
}

export async function cachedCatalog(businessId: string, terminalId: string): Promise<PosCatalog | null> {
  const row = await run<{ catalog: PosCatalog } | undefined>(
    CATALOG,
    "readonly",
    (store) => store.get(`${businessId}:${terminalId}`) as IDBRequest<{ catalog: PosCatalog } | undefined>,
  );
  return row?.catalog ?? null;
}

/** Finds a cached product by barcode, then SKU, then (unless exactOnly) by name. */
export function findInCatalog(catalog: PosCatalog, code: string, exactOnly = false) {
  const needle = code.trim().toLowerCase();
  if (!needle) return null;
  return (
    catalog.items.find((item) => item.barcodes.some((barcode) => barcode.toLowerCase() === needle)) ??
    catalog.items.find((item) => item.sku?.toLowerCase() === needle) ??
    (exactOnly ? undefined : catalog.items.find((item) => item.name.toLowerCase().includes(needle))) ??
    null
  );
}

/** A network failure (no answer at all), as opposed to the server refusing the sale. */
export function isNetworkFailure(error: unknown) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (error instanceof TypeError) return true;
  const code = (error as { code?: string } | null)?.code;
  return code === "SERVICE_UNAVAILABLE";
}
