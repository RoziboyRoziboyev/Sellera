import { describe, expect, it } from "vitest";
import {
  evaluatePilotCriteria,
  formatDurationSec,
  getE2EFixturePilotMetrics,
  parsePilotFilter,
  pilotMetricsSchema,
} from "@/lib/admin/pilot-shared";

describe("admin pilot helpers", () => {
  it("validates pilot_metrics RPC response with Zod and rejects invalid shape", () => {
    const sample = getE2EFixturePilotMetrics();
    expect(pilotMetricsSchema.parse(sample)).toEqual(sample);
    expect(() => pilotMetricsSchema.parse({ leads: -1 })).toThrow();
  });

  it("parses Tashkent dates inclusively into UTC bounds and enforces 92-day max", () => {
    const now = new Date("2026-12-14T12:00:00.000Z"); // Toshkent: 2026-12-14 17:00
    const def = parsePilotFilter({}, now);
    expect(def.from).toBe("2026-12-01");
    expect(def.to).toBe("2026-12-14");
    expect(def.fromIso).toBe("2026-11-30T19:00:00.000Z");
    expect(def.toIso).toBe("2026-12-14T19:00:00.000Z");

    const custom = parsePilotFilter(
      { seller: "namuna", from: "2026-12-10", to: "2026-12-10" },
      now,
    );
    expect(custom.seller).toBe("namuna");
    expect(custom.fromIso).toBe("2026-12-09T19:00:00.000Z");
    expect(custom.toIso).toBe("2026-12-10T19:00:00.000Z");

    // 93 kun -> defaultga qaytadi
    const tooLong = parsePilotFilter(
      { from: "2026-01-01", to: "2026-06-01" },
      now,
    );
    expect(tooLong.from).toBe("2026-12-01");
    expect(tooLong.to).toBe("2026-12-14");
  });

  it("formats durations cleanly", () => {
    expect(formatDurationSec(null)).toBe("—");
    expect(formatDurationSec(45)).toBe("45 s");
    expect(formatDurationSec(60)).toBe("1 daq");
    expect(formatDurationSec(192)).toBe("3 daq 12 s");
  });

  it("evaluates all 3 pilot criteria states accurately", () => {
    const base = getE2EFixturePilotMetrics();

    // tg_lost = 1 -> fail, abandon.lead n=2 over_limit=0 -> pass, atmosActive=false -> atmos_disconnected
    expect(evaluatePilotCriteria(base, false)).toEqual({
      lostLeads: "fail",
      abandonLead: "pass",
      onlineShare: "atmos_disconnected",
    });

    // tg_lost = 0 -> pass, abandon.lead n=0 -> insufficient, atmosActive=true & 15% -> pass
    expect(
      evaluatePilotCriteria(
        {
          ...base,
          tg_lost: 0,
          abandon: {
            ...base.abandon,
            lead: { ...base.abandon.lead, n: 0 },
          },
          online_share_pct: 15.0,
        },
        true,
      ),
    ).toEqual({
      lostLeads: "pass",
      abandonLead: "insufficient",
      onlineShare: "pass",
    });

    // online_share_pct = 14.9 & atmosActive=true -> fail
    expect(
      evaluatePilotCriteria({ ...base, online_share_pct: 14.9 }, true)
        .onlineShare,
    ).toBe("fail");
  });
});
