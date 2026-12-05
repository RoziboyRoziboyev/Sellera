import { describe, expect, it } from "vitest";
import { format, fromSoum, minTiyin, parseDbTiyin, percentOf, roundToSoum, toSoum, toSoumNumber } from "@/lib/money";

describe("money", () => {
  it("formats tiyin as so'm with space thousands", () => {
    expect(format(39800000n)).toBe("398 000 so'm");
    expect(format(0n)).toBe("0 so'm");
    expect(format(123456789000n)).toBe("1 234 567 890 so'm");
    expect(format(39800000n, "ru")).toBe("398 000 сум");
    expect(format(39800000n, "en")).toBe("398,000 UZS");
  });

  it("converts so'm to tiyin", () => {
    expect(fromSoum(398000)).toBe(39800000n);
    expect(fromSoum("398 000")).toBe(39800000n);
    expect(fromSoum(5n)).toBe(500n);
    expect(() => fromSoum(10.5)).toThrow();
    expect(() => fromSoum("abc")).toThrow();
  });

  it("rounds to whole so'm, half up", () => {
    expect(roundToSoum(149n)).toBe(100n);
    expect(roundToSoum(150n)).toBe(200n);
    expect(roundToSoum(-150n)).toBe(-200n);
    expect(toSoum(39800049n)).toBe(398000n);
    expect(toSoumNumber(39800000n)).toBe(398000);
  });

  it("computes percent rounded to so'm", () => {
    expect(percentOf(39800000n, 10)).toBe(3980000n);
    expect(percentOf(39800000n, 20)).toBe(7960000n);
    expect(percentOf(19900000n, 12.5)).toBe(2487500n);
    expect(percentOf(33333n, 10)).toBe(3300n); // 3333.3 tiyin → 33 so'm
    expect(() => percentOf(100n, 101)).toThrow();
  });

  it("parses db values safely", () => {
    expect(parseDbTiyin("39800000")).toBe(39800000n);
    expect(parseDbTiyin(500)).toBe(500n);
    expect(parseDbTiyin(null)).toBe(0n);
    expect(() => parseDbTiyin("1.5")).toThrow();
    expect(() => parseDbTiyin(2 ** 60)).toThrow();
  });

  it("min helper", () => {
    expect(minTiyin(5000000n, 39800000n)).toBe(5000000n);
  });
});
