import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EXPECTED_SCHEMA_VERSION } from "@/config/schema";

describe("schema version guard", () => {
  it("EXPECTED_SCHEMA_VERSION matches highest migration file and >=0015 files insert into schema_migrations", () => {
    const migrationsDir = path.join(process.cwd(), "supabase", "migrations");
    const files = readdirSync(migrationsDir)
      .filter((f) => /^\d{4}_.+\.sql$/.test(f))
      .sort();

    expect(files.length).toBeGreaterThan(0);

    const versions = files.map((f) => Number(f.slice(0, 4)));
    const maxVersion = Math.max(...versions);

    expect(EXPECTED_SCHEMA_VERSION).toBe(maxVersion);

    for (const file of files) {
      const version = Number(file.slice(0, 4));
      if (version < 15) continue;

      const sql = readFileSync(path.join(migrationsDir, file), "utf8");
      expect(sql).toMatch(/insert\s+into\s+public\.schema_migrations/i);
      expect(sql).toMatch(new RegExp(`\\(\\s*${version}\\s*,`));
    }
  });
});
