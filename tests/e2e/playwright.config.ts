import path from "node:path";
import { defineConfig } from "@playwright/test";

const root = path.resolve(__dirname, "../..");

/** Needs a migrated database and a finished `pnpm build` (web built with API_ORIGIN=http://localhost:4000). */
export default defineConfig({
  testDir: ".",
  timeout: 90_000,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: "http://localhost:3000",
    timezoneId: "Africa/Mogadishu",
    trace: "retain-on-failure",
    launchOptions: { executablePath: process.env.E2E_CHROME || undefined },
  },
  webServer: [
    {
      command: "pnpm --filter @daljir/api start",
      cwd: root,
      url: "http://localhost:4000/health",
      reuseExistingServer: !process.env.CI,
      // Short-lived access tokens, so every run also proves that sessions renew themselves.
      env: { ...process.env, JWT_ACCESS_TTL: "10s", AUTH_RATE_LIMIT_MAX: "200" } as Record<string, string>,
    },
    {
      command: "pnpm --filter @daljir/web start",
      cwd: root,
      url: "http://localhost:3000/login",
      reuseExistingServer: !process.env.CI,
    },
  ],
});
