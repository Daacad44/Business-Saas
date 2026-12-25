"use client";

import type { PosSyncResult } from "@daljir/types";
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import * as posApi from "./api";
import { isNetworkFailure, markAttempt, queuedSales, removeQueuedSale } from "./lib/offline-store";

const SYNC_EVERY_MS = 30_000;
const BATCH = 25;

export type SyncState = {
  online: boolean;
  pending: number;
  syncing: boolean;
  /** Sales the server held for a manager in the last sync. */
  conflicts: PosSyncResult[];
  error: string | null;
};

/**
 * Sends sales made offline once the connection is back: on reconnect, every
 * 30 seconds, and on demand. A sale leaves the queue once the server has an
 * answer for it (synced, held as a conflict, or refused); a network failure
 * leaves it queued for the next try.
 */
export function useOfflineSync(owner: { businessId: string; userId: string } | null) {
  const queryClient = useQueryClient();
  const [state, setState] = React.useState<SyncState>({
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    pending: 0,
    syncing: false,
    conflicts: [],
    error: null,
  });
  const running = React.useRef(false);
  const businessId = owner?.businessId;
  const userId = owner?.userId;

  const refreshCount = React.useCallback(async () => {
    if (!businessId || !userId) return;
    try {
      const queue = await queuedSales(businessId, userId);
      setState((current) => ({ ...current, pending: queue.length }));
    } catch {
      // No IndexedDB (private mode): nothing can be queued either.
    }
  }, [businessId, userId]);

  const syncNow = React.useCallback(async () => {
    if (!businessId || !userId || running.current) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    running.current = true;
    setState((current) => ({ ...current, syncing: true, error: null }));
    const conflicts: PosSyncResult[] = [];
    try {
      let queue = await queuedSales(businessId, userId);
      while (queue.length > 0) {
        const batch = queue.slice(0, BATCH);
        let results: PosSyncResult[];
        try {
          results = await posApi.sync(batch.map((sale) => sale.transaction));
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
      await queryClient.invalidateQueries({ queryKey: ["pos"] });
    } finally {
      running.current = false;
      const left = await queuedSales(businessId, userId).catch(() => []);
      setState((current) => ({
        ...current,
        syncing: false,
        pending: left.length,
        conflicts: conflicts.length ? conflicts : current.conflicts,
      }));
    }
  }, [businessId, userId, queryClient]);

  React.useEffect(() => {
    const first = window.setTimeout(() => {
      void refreshCount();
      void syncNow();
    }, 0);
    const online = () => {
      setState((current) => ({ ...current, online: true }));
      void syncNow();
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
