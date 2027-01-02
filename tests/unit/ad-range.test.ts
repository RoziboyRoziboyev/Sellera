import { expect, it } from "vitest";
import { adRange } from "@/lib/analytics/ad-range";

const now = new Date("2026-03-31T19:10:00Z");

it("uses Tashkent midnight, disjoint ranges and clips the current day", () => {
  const range = adRange("7d", "2026-03-31", "2026-04-01", now);
  expect(range.today).toBe("2026-04-01");
  expect(range.previousLabel).toBe("2026-03-29 – 2026-03-30");
  expect(range.previous?.untilIso).toBe(range.current.sinceIso);
  expect(range.current.sinceIso).toBe("2026-03-30T19:00:00.000Z");
  expect(range.current.untilIso).toBe("2026-03-31T19:10:00.001Z");
});

it("allows 92 calendar days and includes the last day in full", () => {
  const range = adRange("today", "2025-12-30", "2026-03-31", now);
  expect(range.invalid).toBe(false);
  expect(range.current.untilIso).toBe("2026-03-31T19:00:00.000Z");
});

it.each([
  ["2025-12-29", "2026-03-31"], ["2026-02-29", "2026-03-01"],
  ["2026-04-01", "2026-04-02"], ["2026-03-02", "2026-03-01"],
  ["2026-03-31", undefined],
])("rejects invalid range %s to %s", (from, to) => {
  expect(adRange("today", from, to, now)).toMatchObject({ invalid: true, previous: null, suffix: "" });
});
