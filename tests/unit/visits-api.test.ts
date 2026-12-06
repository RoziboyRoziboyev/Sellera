import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetRateLimitStore } from "@/lib/rate-limit";

const insertMock = vi.fn();
const maybeSingleMock = vi.fn();

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({
    from: (table: string) => {
      if (table === "funnels") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: maybeSingleMock,
              }),
            }),
          }),
        };
      }
      if (table === "visits") {
        return {
          insert: insertMock,
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
  }),
}));

import { POST } from "@/app/api/v1/visits/route";

const VALID_FUNNEL_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VALID_WORKSPACE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function makeVisitRequest(
  body: string,
  options: { ip?: string; contentType?: string } = {},
) {
  return new Request("http://localhost:3000/api/v1/visits", {
    method: "POST",
    headers: {
      "content-type": options.contentType ?? "application/json",
      "x-forwarded-for": options.ip ?? "203.0.113.10",
    },
    body,
  });
}

describe("POST /api/v1/visits", () => {
  beforeEach(() => {
    resetRateLimitStore();
    insertMock.mockReset();
    maybeSingleMock.mockReset();

    maybeSingleMock.mockResolvedValue({
      data: { id: VALID_FUNNEL_ID, workspace_id: VALID_WORKSPACE_ID },
      error: null,
    });
    insertMock.mockResolvedValue({ error: null });
  });

  it("returns 204 and inserts visit with workspace_id, utm_campaign, and fb_ad_id", async () => {
    const res = await POST(
      makeVisitRequest(
        JSON.stringify({
          funnelId: VALID_FUNNEL_ID,
          visitorId: "visitor-abc-123",
          utm: { source: "fb", campaign: "Watch_Dec" },
          fbAdId: "ad_555",
        }),
        { contentType: "text/plain;charset=UTF-8" },
      ),
    );

    expect(res.status).toBe(204);
    expect(insertMock).toHaveBeenCalledWith({
      workspace_id: VALID_WORKSPACE_ID,
      funnel_id: VALID_FUNNEL_ID,
      visitor_id: "visitor-abc-123",
      utm_campaign: "Watch_Dec",
      fb_ad_id: "ad_555",
    });
  });

  it("returns 400 on invalid payload", async () => {
    const res = await POST(
      makeVisitRequest(JSON.stringify({ funnelId: "not-a-uuid", visitorId: "" })),
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("VALIDATION");
  });

  it("returns 404 when funnel is not active or missing", async () => {
    maybeSingleMock.mockResolvedValueOnce({ data: null, error: null });

    const res = await POST(
      makeVisitRequest(
        JSON.stringify({ funnelId: VALID_FUNNEL_ID, visitorId: "v-1" }),
      ),
    );

    expect(res.status).toBe(404);
    expect(insertMock).not.toHaveBeenCalled();
  });

  it("enforces 60 requests/min rate limit per IP", async () => {
    const payload = JSON.stringify({
      funnelId: VALID_FUNNEL_ID,
      visitorId: "v-rate",
    });

    for (let i = 0; i < 60; i += 1) {
      const res = await POST(makeVisitRequest(payload, { ip: "198.51.100.7" }));
      expect(res.status).toBe(204);
    }

    const blocked = await POST(
      makeVisitRequest(payload, { ip: "198.51.100.7" }),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    const json = await blocked.json();
    expect(json.ok).toBe(false);
    expect(json.error.code).toBe("RATE_LIMITED");
  });
});
