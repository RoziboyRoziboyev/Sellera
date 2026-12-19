import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  STALE_CONFIRMED_HOURS,
  STALE_SHIPPED_DAYS,
} from "@/lib/admin/readiness-shared";
import { USD_RATE_MAX_AGE_DAYS } from "@/lib/telegram/digest";

describe("M18 stale limits consistency (SQL <-> TS)", () => {
  it("0016_m18_daily_digest.sql m18_stale_limits() matches TS constants", () => {
    const sqlPath = path.join(
      process.cwd(),
      "supabase",
      "migrations",
      "0016_m18_daily_digest.sql",
    );
    const sql = readFileSync(sqlPath, "utf8");
    const fnMatch =
      /create\s+or\s+replace\s+function\s+public\.m18_stale_limits\(\)[\s\S]*?as\s+\$\$([\s\S]*?)\$\$/i.exec(
        sql,
      );

    expect(fnMatch).not.toBeNull();
    const body = fnMatch?.[1] ?? "";

    const selectMatch =
      /select\s+interval\s+'(\d+)\s+hours'\s*,\s*interval\s+'(\d+)\s+days'\s*,\s*(\d+)/i.exec(
        body,
      );

    expect(selectMatch).not.toBeNull();
    const sqlConfirmedHours = Number(selectMatch?.[1]);
    const sqlShippedDays = Number(selectMatch?.[2]);
    const sqlListLimit = Number(selectMatch?.[3]);

    expect(sqlConfirmedHours).toBe(STALE_CONFIRMED_HOURS);
    expect(sqlShippedDays).toBe(STALE_SHIPPED_DAYS);
    // 0016_m18_daily_digest.sql (m18_stale_limits().list_limit) — TS da alohida konstanta yo'q, faqat SQL'da 20 ta raqam chiqariladi
    expect(sqlListLimit).toBe(20);

    // docs/RUNBOOK.md 6-bo'lim: USD kursining yangilanish chegarasi 7 kun
    expect(USD_RATE_MAX_AGE_DAYS).toBe(7);
  });
});
