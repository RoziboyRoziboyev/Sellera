import { describe, expect, it } from "vitest";
import {
  adminOrderNumberSchema,
  adminOrdersFilterSchema,
  isValidYmdDate,
  parseAdminOrdersSearchParams,
  parseAdminPeriod,
  parseOrderSearchQuery,
} from "@/lib/admin/filters";

describe("admin filters & Zod validation", () => {
  it("parses valid periods and falls back to 7d on invalid values", () => {
    expect(parseAdminPeriod("today")).toBe("today");
    expect(parseAdminPeriod("7d")).toBe("7d");
    expect(parseAdminPeriod("30d")).toBe("30d");
    expect(parseAdminPeriod("365d")).toBe("7d");
    expect(parseAdminPeriod(undefined)).toBe("7d");
  });

  it("validates order number param strictly", () => {
    expect(adminOrderNumberSchema.parse("1042")).toBe(1042);
    expect(adminOrderNumberSchema.safeParse("0").success).toBe(false);
    expect(adminOrderNumberSchema.safeParse("-5").success).toBe(false);
    expect(adminOrderNumberSchema.safeParse("1042abc").success).toBe(false);
  });

  it("validates calendar YYYY-MM-DD dates and rejects impossible dates", () => {
    expect(isValidYmdDate("2026-12-13")).toBe(true);
    expect(isValidYmdDate("2026-02-28")).toBe(true);
    expect(isValidYmdDate("2026-02-31")).toBe(false);
    expect(isValidYmdDate("13-12-2026")).toBe(false);
  });

  it("rejects invalid UUID, enum, date, or page in strict schema", () => {
    expect(
      adminOrdersFilterSchema.safeParse({
        workspace: "11111111-1111-4111-8111-111111111111",
        stage: "placed",
        payment_status: "paid",
        fulfillment_status: "confirmed",
        from: "2026-12-01",
        to: "2026-12-13",
        q: "+998901234567",
        page: "2",
      }).success,
    ).toBe(true);

    expect(
      adminOrdersFilterSchema.safeParse({ workspace: "not-a-uuid" }).success,
    ).toBe(false);
    expect(
      adminOrdersFilterSchema.safeParse({ stage: "hacked" }).success,
    ).toBe(false);
    expect(
      adminOrdersFilterSchema.safeParse({ from: "2026-02-30" }).success,
    ).toBe(false);
    expect(
      adminOrdersFilterSchema.safeParse({ page: "0" }).success,
    ).toBe(false);
  });

  it("tolerantly cleans URL query parameters", () => {
    const parsed = parseAdminOrdersSearchParams({
      workspace: "invalid",
      stage: "placed",
      from: "2026-02-31",
      to: "2026-12-13",
      page: "3",
    });
    expect(parsed).toEqual({
      workspace: undefined,
      stage: "placed",
      payment_status: undefined,
      fulfillment_status: undefined,
      from: undefined,
      to: "2026-12-13",
      q: undefined,
      page: 3,
    });
  });

  it("parses search query into phone (via phone.ts), order number, or unmatched", () => {
    expect(parseOrderSearchQuery("+998 (90) 123-45-67")).toEqual({
      kind: "phone",
      phone: "998901234567",
    });
    expect(parseOrderSearchQuery("901234567")).toEqual({
      kind: "phone",
      phone: "998901234567",
    });
    expect(parseOrderSearchQuery("#1042")).toEqual({
      kind: "number",
      number: 1042,
    });
    expect(parseOrderSearchQuery("1042")).toEqual({
      kind: "number",
      number: 1042,
    });
    expect(parseOrderSearchQuery("abc drop table")).toEqual({
      kind: "unmatched",
    });
    expect(parseOrderSearchQuery("")).toEqual({ kind: "none" });
  });
});
