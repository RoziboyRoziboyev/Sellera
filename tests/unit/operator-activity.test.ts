import { exportCsv } from "@/lib/analytics/export-csv";
import { expect, it } from "vitest";
import { summarizeActivity } from "@/lib/analytics/operator-activity";

it("counts unique orders by employee and action, excluding external and duplicate events", () => {
  const e = { actor: "seller:a", order_id: "1", type: "fulfillment", action: "confirm" };
  expect(summarizeActivity([e, e, { ...e, type: "stage" }, { ...e, actor: "agent:a" },
    { ...e, action: "call", type: "telegram_action" }, { ...e, order_id: "2", action: "cancel" },
    { ...e, actor: "seller:b", action: "deliver" }])).toEqual([
    { employee: "a", orders: 2, counts: [1, 1, 1, 0, 0, 0] },
    { employee: "b", orders: 1, counts: [0, 0, 0, 0, 1, 0] },
  ]);
});

it("exports quoted cells and treats formula prefixes as text", () => {
  expect(exportCsv([['=A1', 'a,"b"', 5]])).toBe('\uFEFF"\'=A1","a,""b""",5');
});
