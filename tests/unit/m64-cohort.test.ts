import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { parsePilotFilter } from "@/lib/admin/pilot-shared";
import { buildOverviewSummary } from "@/lib/admin/stats";
import { getPilotCohort, parseCohortParams, summarizeCohort, type CohortRow } from "@/lib/analytics/cohort";
import { fromSoum } from "@/lib/money";

const now = new Date("2027-01-20T10:00:00Z");
const rows = (...groups: [number, string, string?][]): CohortRow[] =>
  groups
    .flatMap(([n, status, source = "site"]) => Array.from({ length: n }, () => ({ status, source })))
    .map(({ status, source }, i) => ({
      number: 1001 + i,
      created_at: new Date(Date.parse("2027-01-10T00:00:00Z") + i * 60_000).toISOString(),
      source,
      fulfillment_status: status,
      total_tiyin: "20000000",
      confirmed_at: ["new", "cancelled"].includes(status) ? null : "2027-01-11T00:00:00Z",
    }));

describe("M64: 50 lid guruhi", () => {
  it("topshiriqdagi misol: 60%, 36%, 90%, 18 000, 50 000, 4×", () => {
    const cohort = rows([18, "delivered"], [2, "returned"], [6, "shipped"], [4, "confirmed"], [12, "cancelled"], [8, "new"]);
    const s = summarizeCohort(cohort, 1000, fromSoum(900_000));
    expect(s).toMatchObject({
      leads: 50, full: true, confirmed: 30, delivered: 18, returned: 2, open: 18,
      confirmedPct: 60, deliveredPct: 36, finishedPct: 90, siteConversionPct: 5,
      deliveredTiyin: fromSoum(3_600_000), costPerLead: fromSoum(18_000), costPerDelivery: fromSoum(50_000), roasHundredths: 400n,
    });
  });

  it("bir marta tasdiqlangan va hozirgi holat alohida", () => {
    const cohort = rows([3, "delivered"], [2, "confirmed"], [4, "cancelled"], [1, "new"]);
    // Ikkitasi tasdiqlanib, keyin bekor bo'lgan; bittasi bekordan keyin qayta ochilgan
    for (const i of [5, 6, 9]) cohort[i] = { ...cohort[i], confirmed_at: "2027-01-11T00:00:00Z" };
    expect(summarizeCohort(cohort, 0, null)).toMatchObject({
      leads: 10, confirmed: 5, confirmedPct: 50, everConfirmed: 8, cancelledAfterConfirm: 2, cancelled: 4, open: 3,
    });
  });

  it("sarf kiritilmagan yoki maxraj nol bo'lsa qiymat yo'q, 0 emas", () => {
    expect(summarizeCohort(rows([2, "new"]), 0, null)).toMatchObject({
      siteConversionPct: null, finishedPct: null, deliveredPct: 0, costPerLead: null, costPerDelivery: null, roasHundredths: null,
    });
    expect(summarizeCohort([], 0, fromSoum(1000))).toMatchObject({ confirmedPct: null, costPerLead: null, costPerDelivery: null, full: false });
  });

  it("forma lidi konversiyaga kirmaydi, umumiy songa kiradi", () => {
    const s = summarizeCohort(rows([5, "new"], [15, "new", "form"]), 100, null);
    expect(s).toMatchObject({ leads: 20, site: 5, form: 15, siteConversionPct: 5 });
    const overview = buildOverviewSummary([{
      workspaceId: "w", workspaceName: "w", workspaceSlug: "w", visits: 100, leads: 20, siteLeads: 5,
      checkoutOpened: 0, cod: 0, paid: 0, abandoned: 0, cancelled: 0,
    }]);
    expect(overview.rows[0].leadToVisitPct).toBe(5);
    expect(overview.totals.leadToVisitPct).toBe(5);
  });

  it("parametrlar: Toshkent vaqti, kelajak va buzuq qiymat rad, raqamlar takrorsiz", () => {
    expect(parseCohortParams({ funnel: "choynak", start: "2027-01-10T00:00", exclude: "#1001, 1002 1001", spend: "900 000" }, now)).toMatchObject({
      funnel: "choynak", startIso: "2027-01-09T19:00:00.000Z", excluded: [1001, 1002], spend: fromSoum(900_000),
    });
    expect(parseCohortParams({ funnel: "a b", start: "2027-02-01T00:00", spend: "-5" }, now)).toMatchObject({
      funnel: "", startIso: null, spend: null,
    });
  });

  it("so'rov do'kon, voronka va 50 ta bilan cheklangan; begona voronka topilmaydi", async () => {
    const calls: unknown[][] = [];
    const data: Record<string, unknown> = {
      funnels: [{ id: "f1", slug: "choynak", products: { name: "Choynak" } }],
      orders: rows([50, "new"]),
    };
    const db = {
      from: (table: string) => {
        const query: Record<string, unknown> = {
          then: (resolve: (v: unknown) => void) => resolve({ data: data[table] ?? null, count: 500, error: null }),
        };
        for (const method of ["select", "eq", "gte", "lte", "not", "order", "limit"]) {
          query[method] = (...args: unknown[]) => (calls.push([table, method, ...args]), query);
        }
        return query;
      },
    } as unknown as SupabaseClient;
    const params = parseCohortParams({ funnel: "choynak", start: "2027-01-10T00:00", exclude: "1001" }, now);
    const { report } = await getPilotCohort("ws", params, db, now);
    expect(report?.summary).toMatchObject({ full: true, visits: 500 });
    expect(calls).toContainEqual(["orders", "limit", 50]);
    expect(calls).toContainEqual(["orders", "not", "number", "in", "(1001)"]);
    // To'lgan guruhda tashriflar oxirgi lidgacha
    expect(calls).toContainEqual(["visits", "lte", "created_at", rows([50, "new"])[49].created_at]);
    for (const table of ["funnels", "orders", "visits"]) {
      expect(calls).toContainEqual([table, "eq", "workspace_id", "ws"]);
    }
    expect((await getPilotCohort("ws", { ...params, funnel: "begona" }, db, now)).report).toBeNull();
  });

  it("pilot davri 92 kundan uzun bo'lsa aytiladi", () => {
    expect(parsePilotFilter({ from: "2026-01-01", to: "2026-12-31" }, now).reset).toBe(true);
    expect(parsePilotFilter({ from: "2027-01-01", to: "2027-01-10" }, now).reset).toBe(false);
    expect(parsePilotFilter({}, now).reset).toBe(false);
  });
});
