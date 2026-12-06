import { describe, expect, it } from "vitest";
import { getHealthStatus } from "@/lib/health";

describe("/api/health", () => {
  it("baza ishlaganda 200 va { ok: true, db: 'ok' } qaytaradi", async () => {
    const res = await getHealthStatus(async () => true);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.db).toBe("ok");
    expect(typeof res.body.version).toBe("string");
    expect(Number.isNaN(Date.parse(res.body.time))).toBe(false);
  });

  it("baza xato berganda 503 qaytaradi va ichki xato/sirlarni chiqarmaydi", async () => {
    const res = await getHealthStatus(async () => {
      throw new Error("postgres://secret:password123@db.internal:5432/postgres");
    });

    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
    expect(res.body.db).toBe("error");
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain("password123");
    expect(serialized).not.toContain("postgres://");
    expect(serialized).not.toContain("db.internal");
  });

  it("baza false qaytarganda ham 503 qaytaradi", async () => {
    const res = await getHealthStatus(async () => false);
    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
    expect(res.body.db).toBe("error");
  });
});
