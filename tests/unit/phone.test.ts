import { describe, expect, it } from "vitest";
import { display, masked, normalize } from "@/lib/phone";

describe("phone.normalize", () => {
  it.each([
    ["+998 (90) 123-45-67", "998901234567"],
    ["998901234567", "998901234567"],
    ["90 123 45 67", "998901234567"],
    ["8 90 123 45 67", "998901234567"],
    ["+998 33 555 12 34", "998335551234"],
    ["+998 20 000 00 00", "998200000000"],
  ])("%s → %s", (input, expected) => {
    expect(normalize(input)).toEqual({ ok: true, phone: expected });
  });

  it("rejects empty input", () => {
    expect(normalize("")).toEqual({ ok: false, error: "empty" });
    expect(normalize("   ")).toEqual({ ok: false, error: "empty" });
    expect(normalize(null)).toEqual({ ok: false, error: "empty" });
  });

  it("rejects wrong length or country", () => {
    expect(normalize("+998 90 123 45")).toEqual({ ok: false, error: "format" });
    expect(normalize("+7 900 123 45 67")).toEqual({ ok: false, error: "format" });
  });

  it("rejects unknown operator codes and landlines", () => {
    expect(normalize("+998 12 345 67 89")).toEqual({ ok: false, error: "prefix" });
    expect(normalize("+998 71 200 30 50")).toEqual({ ok: false, error: "prefix" });
  });
});

describe("phone display", () => {
  it("formats and masks", () => {
    expect(display("998901234567")).toBe("+998 90 123 45 67");
    expect(masked("998901234567")).toBe("+998 90 *** ** 67");
  });
});
