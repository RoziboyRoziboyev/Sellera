import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  buildAdReport,
  confirmedPct,
  deliveredPct,
  getAdReport,
  parseAdLevel,
  type AdOrderRow,
} from "@/lib/analytics/ad-report";

function row(overrides: Partial<AdOrderRow> = {}): AdOrderRow {
  return {
    created_at: "2026-12-24T05:00:00.000Z",
    fulfillment_status: "new",
    total_tiyin: "19900000",
    utm_campaign: "Soat",
    utm_content: "Video 1",
    utm_term: "Toshkent",
    fb_campaign_id: "c1",
    fb_adset_id: "s1",
    fb_ad_id: "a1",
    ...overrides,
  };
}

describe("buildAdReport", () => {
  it("counts each outcome once and sums only delivered money", () => {
    const { lines, total } = buildAdReport(
      ["new", "confirmed", "shipped", "delivered", "delivered", "returned", "cancelled"].map(
        (fulfillment_status) => row({ fulfillment_status }),
      ),
      "campaign",
    );
    expect(lines).toHaveLength(1);
    expect(total).toEqual({
      leads: 7,
      confirmed: 5,
      delivered: 2,
      returned: 1,
      cancelled: 1,
      deliveredTiyin: 39800000n,
    });
    expect(deliveredPct(total)).toBe(67);
    expect(confirmedPct(total)).toBe(71);
  });

  it("groups by id and shows the latest name after a rename", () => {
    const { lines } = buildAdReport(
      [row({ utm_campaign: "Eski" }), row({ utm_campaign: "Yangi" })],
      "campaign",
    );
    expect(lines.map((l) => [l.name, l.leads])).toEqual([["Yangi", 2]]);
  });

  it("splits by ad and ranks delivered above raw lead count", () => {
    const { lines } = buildAdReport(
      [
        row({ fb_ad_id: "a1", utm_content: "Ko'p lid" }),
        row({ fb_ad_id: "a1", utm_content: "Ko'p lid" }),
        row({ fb_ad_id: "a2", utm_content: "Sotadi", fulfillment_status: "delivered" }),
      ],
      "ad",
    );
    expect(lines.map((l) => l.name)).toEqual(["Sotadi", "Ko'p lid"]);
  });

  it("keeps unmarked leads and unreplaced macros in one last line", () => {
    const { lines } = buildAdReport(
      [
        row({ fb_campaign_id: null, utm_campaign: null, fulfillment_status: "delivered" }),
        row({ fb_campaign_id: "{{campaign.id}}", utm_campaign: "{{campaign.name}}" }),
        row(),
      ],
      "campaign",
    );
    expect(lines.map((l) => [l.name, l.leads])).toEqual([["Soat", 1], [null, 2]]);
  });

  it("does not invent a percentage without finished orders", () => {
    expect(deliveredPct(buildAdReport([row()], "ad").total)).toBeNull();
    expect(confirmedPct(buildAdReport([], "ad").total)).toBeNull();
  });

  it("falls back to campaign for an unknown level", () => {
    expect(parseAdLevel("x")).toBe("campaign");
    expect(parseAdLevel(["ad"])).toBe("ad");
  });
});

describe("getAdReport", () => {
  function fakeDb(pages: AdOrderRow[][]) {
    const eq = vi.fn();
    let page = 0;
    const builder: Record<string, unknown> = {};
    for (const name of ["select", "gte", "lte", "order"]) builder[name] = () => builder;
    builder.eq = (...args: unknown[]) => {
      eq(...args);
      return builder;
    };
    builder.range = async () => ({ data: pages[Math.min(page++, pages.length - 1)], error: null });
    return { db: { from: () => builder } as never, eq };
  }
  const params = { workspaceId: "w1", sinceIso: "2026-12-18T00:00:00Z", level: "campaign" as const };
  const full = Array.from({ length: 1000 }, () => row());

  it("reads every page and filters each one by workspace", async () => {
    const { db, eq } = fakeDb([full, [row()]]);
    const report = await getAdReport(params, db);
    expect(report?.total.leads).toBe(1001);
    expect(eq.mock.calls).toEqual([["workspace_id", "w1"], ["workspace_id", "w1"]]);
  });

  it("returns null instead of a partial report", async () => {
    expect(await getAdReport(params, fakeDb([full]).db)).toBeNull();
  });
});
