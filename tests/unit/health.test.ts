import { describe, expect, it } from "vitest";
import { EXPECTED_SCHEMA_VERSION } from "@/config/schema";
import { getHealthStatus } from "@/lib/health";

describe("/api/health", () => {
  it("baza va schema mos bo'lganda 200 va schema.ok=true qaytaradi", async () => {
    const res = await getHealthStatus(
      async () => true,
      async () => EXPECTED_SCHEMA_VERSION,
    );

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.db).toBe("ok");
    expect(res.body.schema).toEqual({
      expected: EXPECTED_SCHEMA_VERSION,
      db: EXPECTED_SCHEMA_VERSION,
      ok: true,
    });
    expect(typeof res.body.version).toBe("string");
    expect(Number.isNaN(Date.parse(res.body.time))).toBe(false);
  });

  it("baza versiyasi kutilgandan oldinda bo'lsa ham 200 (ok: true) qaytaradi", async () => {
    const res = await getHealthStatus(
      async () => true,
      async () => EXPECTED_SCHEMA_VERSION + 1,
    );

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.schema).toEqual({
      expected: EXPECTED_SCHEMA_VERSION,
      db: EXPECTED_SCHEMA_VERSION + 1,
      ok: true,
    });
  });

  it("baza versiyasi orqada bo'lsa 503 va schema.ok=false qaytaradi", async () => {
    const res = await getHealthStatus(
      async () => true,
      async () => EXPECTED_SCHEMA_VERSION - 1,
    );

    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
    expect(res.body.db).toBe("ok");
    expect(res.body.schema).toEqual({
      expected: EXPECTED_SCHEMA_VERSION,
      db: EXPECTED_SCHEMA_VERSION - 1,
      ok: false,
    });
  });

  it("schema_version() topilmasa (null) 503 qaytaradi", async () => {
    const res = await getHealthStatus(
      async () => true,
      async () => null,
    );

    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
    expect(res.body.schema).toEqual({
      expected: EXPECTED_SCHEMA_VERSION,
      db: null,
      ok: false,
    });
  });

  it("baza xato berganda 503 qaytaradi va ichki xato/sirlarni chiqarmaydi", async () => {
    const res = await getHealthStatus(async () => {
      throw new Error("postgres://secret:password123@db.internal:5432/postgres");
    });

    expect(res.status).toBe(503);
    expect(res.body.ok).toBe(false);
    expect(res.body.db).toBe("error");
    expect(res.body.schema.ok).toBe(false);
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
