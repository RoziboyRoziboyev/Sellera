import { describe, expect, it } from "vitest";
import { summarizeLeadGuard } from "@/lib/orders/lead-guard";

describe("summarizeLeadGuard", () => {
  it("counts accepted and rejected attempts for 24h and 7d, sorted by reason", () => {
    const now = Date.parse("2026-12-27T12:00:00Z");
    const recent = "2026-12-27T10:00:00Z";
    const old = "2026-12-24T10:00:00Z";
    expect(
      summarizeLeadGuard(
        [
          { error: "accepted:no_token", received_at: recent },
          { error: "rejected:ip_limit", received_at: recent },
          { error: "rejected:ip_limit", received_at: old },
          { error: "boshqa", received_at: recent },
          { error: null, received_at: recent },
        ],
        now,
      ),
    ).toEqual({
      ok: true,
      accepted24h: 1,
      rejected24h: 1,
      accepted7d: 1,
      rejected7d: 2,
      reasons7d: [
        { code: "rejected:ip_limit", count: 2 },
        { code: "accepted:no_token", count: 1 },
      ],
    });
  });
});
