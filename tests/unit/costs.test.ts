import { expect, it } from "vitest";
import { calculateCosts, readCost } from "@/lib/analytics/costs";

const row = { leads: 10, confirmed: 5, delivered: 2, deliveredTiyin: 150000n };
it("distinguishes blank, invalid and explicit zero", () => {
  for (const value of ["", " ", "-1", "1.1", "1e3", "1".repeat(17)]) expect(readCost(value)).toBeNull();
  expect(readCost("0")).toBe(0n);
  expect(readCost("9 999 999 999 999 999")).toBe(999999999999999900n);
  expect(calculateCosts(row, null, 0n, 0n).balance).toBeNull();
  expect(calculateCosts(row, 0n, 0n, 0n).roasHundredths).toBeNull();
});
it("uses delivered revenue, total costs and integer ratios", () => {
  expect(calculateCosts(row, 40000n, 100000n, 30000n)).toEqual({
    lead: 4000n, confirmation: 8000n, delivery: 20000n, roasHundredths: 375n, balance: -20000n,
  });
  expect(calculateCosts({ ...row, delivered: 0 }, 100n, null, null).delivery).toBeNull();
});
