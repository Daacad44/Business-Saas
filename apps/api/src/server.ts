import { syncReferenceData } from "@daljir/database";
import { createApp } from "./app.js";
import { env, isProd, webOriginIsLocal } from "./lib/env.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";

async function main() {
  const result = await syncReferenceData(prisma);
  logger.info("Permission catalog synced", {
    catalogSize: result.catalogSize,
    permissionCount: result.permissionCount,
    unknownKeyCount: result.unknownKeys.length,
    systemRoleGrantsAdded: result.systemRoleGrantsAdded,
    rolePermissionCount: result.rolePermissionCount,
  });

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info("Daljir API listening", { port: env.PORT, origin: env.API_ORIGIN });
    if (isProd && webOriginIsLocal) {
      logger.error(
        "WEB_ORIGIN is still localhost: password reset links and Google sign-in will not work. Set it to the site address, e.g. https://daljirone.com",
      );
    }
  });

  // Let in-flight sales and payments finish when a deploy replaces this container.
  const shutdown = (signal: string) => {
    logger.info("Shutting down", { signal });
    server.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  logger.error("Fatal: API failed to start", {
    error: error instanceof Error ? error.message : "unknown error",
  });
  console.error(error);
  process.exit(1);
});
