import { defineConfig, devices } from "@playwright/test";
import { APP_URL, STACK_URL } from "./tests/integration/env";

// Odatda portda turgan begona serverga ulanilmaydi: Playwright "port band" deb to'xtaydi.
// Test yozayotganda INTEGRATION_REUSE=1 bilan ishlab turgan serverni qayta ishlatish mumkin,
// u ham `global-setup.ts` da sinov bazasiga ulanganini isbotlaydi.
const reuseExistingServer = process.env.INTEGRATION_REUSE === "1";

/** Haqiqiy Postgres + production build. Oddiy e2e (`playwright.config.ts`) bazasiz, fixture bilan ishlaydi. */
export default defineConfig({
  testDir: "tests/integration",
  testMatch: "**/*.spec.ts",
  globalSetup: "./tests/integration/global-setup.ts",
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
    { command: "npx tsx tests/integration/stack.ts", url: `${STACK_URL}/ready`, timeout: 60_000, reuseExistingServer },
    {
      command: "npx tsx tests/integration/app.ts",
      url: `${APP_URL}/api/health`,
      timeout: 300_000,
      reuseExistingServer,
    },
  ],
});
