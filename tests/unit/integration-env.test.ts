import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appEnv, APP_URL, isolatedEnv, STACK_URL } from "../integration/env";

const dir = mkdtempSync(join(tmpdir(), "sellera-env-"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("integratsiya sinovi muhiti", () => {
  it("terminal va .env.local dagi begona kalitlar o'tmaydi", () => {
    const file = join(dir, ".env.local");
    writeFileSync(file, "# izoh\nATMOS_CONSUMER_SECRET=haqiqiy\nexport SENTRY_DSN = 'haqiqiy'\nSUPABASE_SERVICE_ROLE_KEY=haqiqiy\n");
    const env = isolatedEnv(appEnv, { PATH: "/bin", SUPABASE_SERVICE_ROLE_KEY: "haqiqiy", OPENAI_API_KEY: "haqiqiy" }, [file]);
    expect(Object.values(env)).not.toContain("haqiqiy");
    expect(env).toMatchObject({ PATH: "/bin", ATMOS_CONSUMER_SECRET: "", SENTRY_DSN: "" });
    expect(env.SUPABASE_SERVICE_ROLE_KEY).toBe(appEnv.SUPABASE_SERVICE_ROLE_KEY);
    expect(env).not.toHaveProperty("OPENAI_API_KEY");
    rmSync(dir, { recursive: true });
  });

  it("serverlar faqat 127.0.0.1 da, baza faqat mahalliy", async () => {
    expect([APP_URL, STACK_URL].map((u) => new URL(u).hostname)).toEqual(["127.0.0.1", "127.0.0.1"]);
    for (const url of ["postgresql://u:p@db.example.com/postgres", "postgresql://u:p@localhost/postgres?host=db.example.com"]) {
      vi.resetModules();
      vi.stubEnv("INTEGRATION_PG_URL", url);
      await expect(import("../integration/env")).rejects.toThrow();
    }
  });
});
