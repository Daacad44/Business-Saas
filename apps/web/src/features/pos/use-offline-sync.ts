"use client";

import type { PosSyncResult } from "@daljir/types";
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import * as posApi from "./api";
import { isDue, isNetworkFailure, markAttempt, queuedSales, removeQueuedSale } from "./lib/offline-store";

const SYNC_EVERY_MS = 30_000;
const BATCH = 25;

export type SyncState = {
  online: boolean;
  pending: number;
  syncing: boolean;
  /** Sales the server held for a manager in the last sync. */
  conflicts: PosSyncResult[];
  error: string | null;
  /** When the queue was last emptied or sent, and when a waiting sale will next be tried. */
  lastSyncAt: string | null;
  nextRetryAt: string | null;
};

/** One sync at a time across every tab of this browser, where the browser allows it. */
async function exclusive(work: () => Promise<void>) {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) return work();
  await locks.request("daljir-pos-sync", { ifAvailable: true }, async (lock) => {
    if (lock) await work();
  });
}

/**
 * Sends sales made offline once the connection is back: on reconnect, every
 * 30 seconds, and on demand. A sale leaves the queue once the server has an
 * answer for it (synced, held as a conflict, or refused). A failure leaves it
 * queued and backs it off (15s, 30s, 1m… up to 10m) so a bad sale cannot
 * hold up the till; "Sync now" tries everything at once. Afterwards the till
 * tells the server how many sales it still holds, for the tills page.
 */
export function useOfflineSync(owner: { businessId: string; userId: string; terminalId?: string | null } | null) {
  const queryClient = useQueryClient();
  const [state, setState] = React.useState<SyncState>({
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    pending: 0,
    syncing: false,
    conflicts: [],
    error: null,
    lastSyncAt: null,
    nextRetryAt: null,
  });
  const running = React.useRef(false);
  const businessId = owner?.businessId;
  const userId = owner?.userId;
  const terminalId = owner?.terminalId ?? null;

  const refreshCount = React.useCallback(async () => {
    if (!businessId || !userId) return;
    try {
      const queue = await queuedSales(businessId, userId);
      setState((current) => ({ ...current, pending: queue.length }));
    } catch {
      // No IndexedDB (private mode): nothing can be queued either.
    }
  }, [businessId, userId]);

  const syncNow = React.useCallback(
    async (options: { force?: boolean } = {}) => {
      if (!businessId || !userId || running.current) return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      running.current = true;
      setState((current) => ({ ...current, syncing: true, error: null }));
      const conflicts: PosSyncResult[] = [];
      let reached = false;
      try {
        await exclusive(async () => {
          let queue = (await queuedSales(businessId, userId)).filter((sale) => options.force || isDue(sale));
          while (queue.length > 0) {
            const batch = queue.slice(0, BATCH);
            let results: PosSyncResult[];
            try {
              results = await posApi.sync(batch.map((sale) => sale.transaction));
              reached = true;
            } catch (error) {
              const message = error instanceof Error ? error.message : "Sync failed";
              await Promise.all(batch.map((sale) => markAttempt(sale, message)));
              setState((current) => ({ ...current, error: isNetworkFailure(error) ? null : message }));
              break;
            }
            for (const result of results) {
              await removeQueuedSale(result.clientTransactionId);
              if (result.status !== "SYNCED") conflicts.push(result);
            }
            queue = queue.slice(BATCH);
          }
        });
        await queryClient.invalidateQueries({ queryKey: ["pos"] });
      } finally {
        running.current = false;
        const left = await queuedSales(businessId, userId).catch(() => []);
        const waits = left.flatMap((sale) => (sale.nextAttemptAt ? [sale.nextAttemptAt] : [])).sort();
        if (terminalId && (reached || left.length === 0)) {
          await posApi.heartbeat(terminalId, left.length).catch(() => undefined);
        }
        setState((current) => ({
          ...current,
          syncing: false,
          pending: left.length,
          conflicts: conflicts.length ? conflicts : current.conflicts,
          lastSyncAt: reached || left.length === 0 ? new Date().toISOString() : current.lastSyncAt,
          nextRetryAt: waits[0] ?? null,
        }));
      }
    },
    [businessId, userId, terminalId, queryClient],
  );

  React.useEffect(() => {
    const first = window.setTimeout(() => {
      void refreshCount();
      void syncNow();
    }, 0);
    const online = () => {
      setState((current) => ({ ...current, online: true }));
      // Back online: everything waiting gets a chance at once.
      void syncNow({ force: true });
    };
    const offline = () => setState((current) => ({ ...current, online: false }));
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    const timer = window.setInterval(() => void syncNow(), SYNC_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
      window.clearInterval(timer);
    };
  }, [refreshCount, syncNow]);

  const dismissConflicts = React.useCallback(() => setState((current) => ({ ...current, conflicts: [] })), []);

  return { ...state, syncNow, refreshCount, dismissConflicts };
}
