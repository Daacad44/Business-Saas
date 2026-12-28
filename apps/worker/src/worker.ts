import { Queue, Worker } from "bullmq";
import { env } from "./env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { createRedisConnection } from "./queues/connection.js";
import {
  DEBT_SCAN_JOB_NAME,
  DEBT_SCAN_SCHEDULER_ID,
  DISPATCH_QUEUE_NAME,
  INVENTORY_RECONCILIATION_JOB_NAME,
  INVENTORY_RECONCILIATION_SCHEDULER_ID,
  LEDGER_POSTING_JOB_NAME,
  LEDGER_POSTING_SCHEDULER_ID,
  PAYMENT_REQUESTS_JOB_NAME,
  PAYMENT_REQUESTS_SCHEDULER_ID,
  WEBHOOKS_JOB_NAME,
  WEBHOOKS_SCHEDULER_ID,
  ANOMALY_SCAN_JOB_NAME,
  ANOMALY_SCAN_SCHEDULER_ID,
  RESERVATION_EXPIRY_JOB_NAME,
  RESERVATION_EXPIRY_SCHEDULER_ID,
  NOTIFICATION_DISPATCH_JOB_NAME,
  MORNING_BRIEF_JOB_NAME,
  MORNING_BRIEF_SCHEDULER_ID,
  SCHEDULER_QUEUE_NAME,
} from "./queues/names.js";
import { runDebtScan } from "./jobs/debt-scan.job.js";
import { runNightlyReconciliation, runReservationExpiry } from "./jobs/inventory-maintenance.job.js";
import { runAnomalyScan } from "./jobs/anomaly-scan.job.js";
import { runMorningBriefs } from "./jobs/morning-brief.job.js";
import { runPaymentRequests, runWebhooks } from "./jobs/integrations.job.js";
import { runLedgerPosting } from "./jobs/ledger-posting.job.js";
import { processNotificationDispatchJob } from "./jobs/notification-dispatch.job.js";
import { startHealthServer } from "./health/server.js";
import { registerGracefulShutdown } from "./shutdown.js";

async function main() {
  logger.info("Starting Daljir automation worker", {
    automationScanIntervalMinutes: env.AUTOMATION_SCAN_INTERVAL_MINUTES,
  });

  // A single ioredis connection is shared by both queues/workers; BullMQ
  // requires `maxRetriesPerRequest: null` (set in createRedisConnection).
  const redisConnection = createRedisConnection();

  await new Promise<void>((resolve, reject) => {
    redisConnection.once("ready", () => resolve());
    redisConnection.once("error", (error: Error) => reject(error));
  }).catch((error: unknown) => {
    logger.error("Could not connect to Redis — failing fast", {
      error: error instanceof Error ? error.message : "unknown error",
    });
    process.exit(1);
  });

  // Without a listener, a later Redis outage is reported only as "Unhandled error event".
  redisConnection.on("error", (error: Error) => {
    logger.error("Redis connection error", { error: error.message });
  });

  const schedulerQueue = new Queue(SCHEDULER_QUEUE_NAME, { connection: redisConnection });
  const dispatchQueue = new Queue(DISPATCH_QUEUE_NAME, { connection: redisConnection });

  // Repeatable job: scans due/overdue debts across all businesses.
  await schedulerQueue.upsertJobScheduler(
    DEBT_SCAN_SCHEDULER_ID,
    { every: env.AUTOMATION_SCAN_INTERVAL_MINUTES * 60_000 },
    {
      name: DEBT_SCAN_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 100 }, removeOnFail: { count: 100 } },
    },
  );

  await schedulerQueue.upsertJobScheduler(
    RESERVATION_EXPIRY_SCHEDULER_ID,
    { every: 5 * 60_000 },
    {
      name: RESERVATION_EXPIRY_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 50 } },
    },
  );
  // Mobile-money payment requests: sent soon after they are made.
  await schedulerQueue.upsertJobScheduler(
    PAYMENT_REQUESTS_SCHEDULER_ID,
    { every: 10_000 },
    {
      name: PAYMENT_REQUESTS_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 50 } },
    },
  );
  // Unusual activity, every 6 hours.
  await schedulerQueue.upsertJobScheduler(
    ANOMALY_SCAN_SCHEDULER_ID,
    { every: 6 * 60 * 60_000 },
    {
      name: ANOMALY_SCAN_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 20 }, removeOnFail: { count: 20 } },
    },
  );
  // Morning briefs: every 15 minutes, each person gets theirs once from 07:00 business time.
  await schedulerQueue.upsertJobScheduler(
    MORNING_BRIEF_SCHEDULER_ID,
    { every: 15 * 60_000 },
    {
      name: MORNING_BRIEF_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 20 }, removeOnFail: { count: 20 } },
    },
  );
  // Webhook events and deliveries.
  await schedulerQueue.upsertJobScheduler(
    WEBHOOKS_SCHEDULER_ID,
    { every: 30_000 },
    {
      name: WEBHOOKS_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 50 } },
    },
  );
  // Posts finished documents to the general ledger.
  await schedulerQueue.upsertJobScheduler(
    LEDGER_POSTING_SCHEDULER_ID,
    { every: 3 * 60_000 },
    {
      name: LEDGER_POSTING_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 50 }, removeOnFail: { count: 50 } },
    },
  );
  // 02:00 Mogadishu time (UTC+3), when stock is quiet.
  await schedulerQueue.upsertJobScheduler(
    INVENTORY_RECONCILIATION_SCHEDULER_ID,
    { pattern: "0 23 * * *", tz: "UTC" },
    {
      name: INVENTORY_RECONCILIATION_JOB_NAME,
      data: {},
      opts: { removeOnComplete: { count: 30 }, removeOnFail: { count: 30 } },
    },
  );

  const schedulerWorker = new Worker(
    SCHEDULER_QUEUE_NAME,
    async (job) => {
      if (job.name === RESERVATION_EXPIRY_JOB_NAME) return runReservationExpiry();
      if (job.name === LEDGER_POSTING_JOB_NAME) return runLedgerPosting();
      if (job.name === PAYMENT_REQUESTS_JOB_NAME) return runPaymentRequests();
      if (job.name === WEBHOOKS_JOB_NAME) return runWebhooks();
      if (job.name === ANOMALY_SCAN_JOB_NAME) return runAnomalyScan();
      if (job.name === MORNING_BRIEF_JOB_NAME) return runMorningBriefs();
      if (job.name === INVENTORY_RECONCILIATION_JOB_NAME) {
        const result = await runNightlyReconciliation();
        logger.info("Inventory reconciliation finished", { jobId: job.id, ...result });
        return result;
      }
      if (job.name !== DEBT_SCAN_JOB_NAME) return;
      logger.info("Running debt scan", { jobId: job.id });
      const result = await runDebtScan(async (executionId) => {
        await dispatchQueue.add(
          NOTIFICATION_DISPATCH_JOB_NAME,
          { executionId },
          { jobId: executionId, attempts: 1, removeOnComplete: { count: 1000 }, removeOnFail: { count: 1000 } },
        );
      });
      logger.info("Debt scan job finished", { jobId: job.id, ...result });
      return result;
    },
    { connection: redisConnection, concurrency: 1 },
  );

  const dispatchWorker = new Worker(
    DISPATCH_QUEUE_NAME,
    async (job) => {
      logger.info("Processing notification dispatch job", { jobId: job.id, executionId: job.data.executionId });
      return processNotificationDispatchJob(job.data);
    },
    { connection: redisConnection, concurrency: 5 },
  );

  schedulerWorker.on("failed", (job, error) => {
    logger.error("Scheduler job failed", { jobId: job?.id, error: error.message });
  });
  dispatchWorker.on("failed", (job, error) => {
    logger.error("Dispatch job failed", { jobId: job?.id, executionId: job?.data?.executionId, error: error.message });
  });

  const healthServer = startHealthServer({ prisma, redis: redisConnection });

  registerGracefulShutdown({
    workers: [schedulerWorker, dispatchWorker],
    queues: [schedulerQueue, dispatchQueue],
    redisConnections: [redisConnection],
    prisma,
    healthServer,
  });

  logger.info("Worker is running", {
    queues: [SCHEDULER_QUEUE_NAME, DISPATCH_QUEUE_NAME],
  });
}

main().catch((error) => {
  logger.error("Fatal error starting worker", { error: error instanceof Error ? error.message : "unknown error" });
  process.exit(1);
});
