import { defineConfig, devices } from "@playwright/test";
import { APP_PORT, APP_URL, appEnv, STACK_URL } from "./tests/integration/env";

/** Haqiqiy Postgres + production build. Oddiy e2e (`playwright.config.ts`) bazasiz, fixture bilan ishlaydi. */
export default defineConfig({
  testDir: "tests/integration",
  testMatch: "**/*.spec.ts",
  timeout: 45_000,
  workers: 1,
  retries: 0,
  use: {
    baseURL: APP_URL,
    trace: "retain-on-failure",
    ...(process.env.CHROME_BIN
      ? { launchOptions: { executablePath: process.env.CHROME_BIN, args: ["--no-sandbox"] } }
      : {}),
  },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    { command: "npx tsx tests/integration/stack.ts", url: `${STACK_URL}/ready`, timeout: 60_000, reuseExistingServer: !process.env.CI },
    {
      command: `npx next build && npx next start --port ${APP_PORT}`,
      url: `${APP_URL}/api/health`,
      timeout: 300_000,
      reuseExistingServer: !process.env.CI,
      env: { ...appEnv, NODE_OPTIONS: "--require ./tests/integration/redirect-external.cjs" },
    },
  ],
});
