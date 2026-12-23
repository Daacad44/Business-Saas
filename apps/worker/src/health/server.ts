import http from "node:http";
import type { Server } from "node:http";
import type { Redis } from "ioredis";
import type { PrismaClient } from "@prisma/client";
import { env } from "../env.js";
import { logger } from "../lib/logger.js";

export type HealthDeps = {
  prisma: PrismaClient;
  redis: Redis;
};

async function succeeds(check: () => Promise<unknown>): Promise<boolean> {
  try {
    await check();
    return true;
  } catch {
    return false; // The caller reports the failed dependency by name.
  }
}

async function respondReady(deps: HealthDeps, res: http.ServerResponse): Promise<void> {
  const [database, redis] = await Promise.all([
    succeeds(() => deps.prisma.$queryRaw`SELECT 1`),
    succeeds(() => deps.redis.ping()),
  ]);
  const ok = database && redis;
  res.writeHead(ok ? 200 : 503, { "content-type": "application/json" });
  res.end(JSON.stringify({ status: ok ? "ready" : "not_ready", database, redis }));
}

/**
 * Minimal HTTP liveness/readiness endpoint so Coolify (or any orchestrator)
 * can health-check the worker process. `/health` returns 200 as soon as
 * the process is up; `/ready` additionally verifies Postgres and Redis
 * connectivity.
 */
export function startHealthServer(deps: HealthDeps): Server {
  const server = http.createServer((req, res) => {
    if (req.url === "/ready") {
      void respondReady(deps, res);
      return;
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok", service: "daljir-worker" }));
  });

  server.listen(env.WORKER_HEALTH_PORT, () => {
    logger.info(`Worker health server listening on port ${env.WORKER_HEALTH_PORT}`);
  });

  return server;
}
