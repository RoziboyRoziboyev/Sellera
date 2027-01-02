import { describe, expect, it } from "vitest";
import {
  buildOverviewSummary,
  computeConversionPct,
  getTashkentPeriodStartIso,
} from "@/lib/admin/stats";

describe("admin stats & conversions", () => {
  it("computes conversion percentages safely and guards against division by zero", () => {
    expect(computeConversionPct(0, 0)).toBeNull();
    expect(computeConversionPct(5, 0)).toBeNull();
    expect(computeConversionPct(0, 100)).toBe(0);
    expect(computeConversionPct(15, 200)).toBe(7.5);
    expect(computeConversionPct(1, 3)).toBe(33.3);
  });

  it("aggregates exact workspace count rows into overview summary with totals row", () => {
    const summary = buildOverviewSummary([
      {
        workspaceId: "ws-1",
        workspaceName: "Do'kon 1",
        workspaceSlug: "dokon-1",
        visits: 2000,
        leads: 100,
        siteLeads: 100,
        checkoutOpened: 60,
        cod: 25,
        paid: 10,
        abandoned: 50,
        cancelled: 5,
      },
      {
        workspaceId: "ws-2",
        workspaceName: "Do'kon 2",
        workspaceSlug: "dokon-2",
        visits: 0,
        leads: 0,
        siteLeads: 0,
        checkoutOpened: 0,
        cod: 0,
        paid: 0,
        abandoned: 0,
        cancelled: 0,
      },
    ]);

    expect(summary.rows[0]?.leadToVisitPct).toBe(5);
    expect(summary.rows[0]?.codToLeadPct).toBe(25);
    expect(summary.rows[1]?.leadToVisitPct).toBeNull();
    expect(summary.rows[1]?.codToLeadPct).toBeNull();

    expect(summary.totals).toEqual({
      visits: 2000,
      leads: 100,
      checkoutOpened: 60,
      cod: 25,
      paid: 10,
      abandoned: 50,
      cancelled: 5,
      leadToVisitPct: 5,
      codToLeadPct: 25,
    });
  });

  it("computes Tashkent UTC+5 boundaries for today, 7d, and 30d", () => {
    // 2026-12-13T01:30:00+05:00 = 2026-12-12T20:30:00Z (Toshkentda allaqachon 13-dekabr)
    const now = new Date("2026-12-12T20:30:00.000Z");

    expect(getTashkentPeriodStartIso("today", now)).toBe(
      "2026-12-12T19:00:00.000Z", // 2026-12-13 00:00+05:00
    );
    expect(getTashkentPeriodStartIso("7d", now)).toBe(
      "2026-12-06T19:00:00.000Z", // 2026-12-07 00:00+05:00
    );
    expect(getTashkentPeriodStartIso("30d", now)).toBe(
      "2026-11-13T19:00:00.000Z", // 2026-11-14 00:00+05:00
    );
  });
});
