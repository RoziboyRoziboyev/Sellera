import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  buildDailyPoints,
  formatDayLabel,
  getDailyOrderStats,
  toTashkentDay,
} from "@/lib/orders/daily-stats";

const NOW = new Date("2026-12-22T06:00:00.000Z");

function mockDb(pages: Array<unknown[] | { error: string }>) {
  const calls: { eq: Array<[string, unknown]>; ranges: Array<[number, number]> } = {
    eq: [],
    ranges: [],
  };
  const db = {
    from() {
      const builder = {
        select: () => builder,
        gte: () => builder,
        lte: () => builder,
        order: () => builder,
        eq(col: string, val: unknown) {
          calls.eq.push([col, val]);
          return builder;
        },
        async range(from: number, to: number) {
          calls.ranges.push([from, to]);
          const page = pages[Math.min(calls.ranges.length, pages.length) - 1]!;
          return Array.isArray(page)
            ? { data: page, error: null }
            : { data: null, error: { message: page.error } };
        },
      };
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, calls };
}

const row = (created_at: string, stage = "placed") => ({ id: "x", created_at, stage });

describe("M28 daily order stats", () => {
  it("kunlarni Toshkent vaqti bo'yicha ajratadi (UTC 19:00 = yangi kun)", () => {
    expect(toTashkentDay("2026-12-21T18:59:59.000Z")).toBe("2026-12-21");
    expect(toTashkentDay("2026-12-21T19:00:00.000Z")).toBe("2026-12-22");
    expect(formatDayLabel("2026-12-22")).toBe("22.12");
  });

  it("bo'sh kunlar 0 bilan qoladi, davrdan tashqari qatorlar sanalmaydi", () => {
    const points = buildDailyPoints(
      [
        row("2026-12-22T01:00:00.000Z"),
        row("2026-12-22T02:00:00.000Z", "abandoned"),
        row("2026-12-01T02:00:00.000Z"),
      ],
      7,
      NOW,
    );
    expect(points).toHaveLength(7);
    expect(points[0]).toEqual({ day: "2026-12-16", leads: 0, placed: 0 });
    expect(points[6]).toEqual({ day: "2026-12-22", leads: 2, placed: 1 });
  });

  it("workspace filtri qo'yiladi; null bo'lsa (asoschi) qo'yilmaydi", async () => {
    const own = mockDb([[row("2026-12-22T01:00:00.000Z")]]);
    await getDailyOrderStats(own.db, { workspaceId: "ws-1", days: 7, now: NOW });
    expect(own.calls.eq).toEqual([["workspace_id", "ws-1"]]);

    const all = mockDb([[]]);
    await getDailyOrderStats(all.db, { workspaceId: null, days: 7, now: NOW });
    expect(all.calls.eq).toEqual([]);
  });

  it("1000 qatordan oshsa keyingi sahifani o'qiydi", async () => {
    const full = Array.from({ length: 1000 }, () => row("2026-12-22T01:00:00.000Z"));
    const { db, calls } = mockDb([full, [row("2026-12-22T01:00:00.000Z")]]);
    const points = await getDailyOrderStats(db, { workspaceId: "ws-1", days: 7, now: NOW });
    expect(calls.ranges).toEqual([
      [0, 999],
      [1000, 1999],
    ]);
    expect(points?.[6]?.leads).toBe(1001);
  });

  it("chegaradan oshsa null (chala grafik yo'q), baza xatosida throw", async () => {
    const full = Array.from({ length: 1000 }, () => row("2026-12-22T01:00:00.000Z"));
    const big = mockDb([full]);
    expect(
      await getDailyOrderStats(big.db, { workspaceId: "ws-1", days: 7, now: NOW }),
    ).toBeNull();
    expect(big.calls.ranges).toHaveLength(10);

    const bad = mockDb([{ error: "boom" }]);
    await expect(
      getDailyOrderStats(bad.db, { workspaceId: "ws-1", days: 7, now: NOW }),
    ).rejects.toThrow("boom");
  });
});
