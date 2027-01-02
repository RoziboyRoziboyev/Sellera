import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/admin/audit", () => ({ writeAdminAuditLog: vi.fn() }));

import { applyOperatorAction, saveOrderFollowup } from "@/lib/orders/operator-actions";

const ORDER = "11111111-1111-4111-8111-111111111111";
const base = { workspaceId: "ws", orderId: ORDER, actor: "seller:b@b.uz" };
const rpc = vi.fn();
const filters: unknown[][] = [];

function dbWith(row: Record<string, unknown> | null): SupabaseClient {
  const query = {
    select: () => query,
    eq: (...args: unknown[]) => (filters.push(args), query),
    maybeSingle: async () => ({ data: row, error: null }),
  };
  return { from: () => query, rpc } as unknown as SupabaseClient;
}

beforeEach(() => {
  filters.length = 0;
  rpc.mockReset().mockResolvedValue({ data: true, error: null });
});

describe("eskirgan sahifadagi amal", () => {
  it("holat o'zgargan bo'lsa RPC chaqirilmaydi, o'qish do'kon bilan cheklangan", async () => {
    const res = await applyOperatorAction(dbWith({ fulfillment_status: "confirmed" }), {
      ...base, action: "cancel", cancelReason: "expensive", expectedStatus: "new",
    });
    expect(res).toEqual({ ok: true, changed: false });
    expect(rpc).not.toHaveBeenCalled();
    expect(filters).toContainEqual(["workspace_id", "ws"]);
  });

  it("holat mos bo'lsa odatdagidek o'tadi, begona buyurtma topilmaydi", async () => {
    rpc.mockResolvedValue({ data: [{ changed: true }], error: null });
    expect(
      await applyOperatorAction(dbWith({ fulfillment_status: "new" }), { ...base, action: "confirm", expectedStatus: "new" }),
    ).toEqual({ ok: true, changed: true });
    expect(
      await applyOperatorAction(dbWith(null), { ...base, action: "confirm", expectedStatus: "new" }),
    ).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("izoh: boshqa xodim yozgan bo'lsa ustidan yozilmaydi", async () => {
    const res = await saveOrderFollowup(dbWith({ operator_note: "yangi", callback_at: null }), {
      ...base, note: "meniki", callbackLocal: "", previous: { note: "", callbackLocal: "" },
    });
    expect(res).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("vaqtga tegilmasa bazadagi aniq vaqt qaytadi (o'tib ketgan vaqt izohni to'smaydi)", async () => {
    const saved = "2027-01-01T05:10:17+00:00";
    await saveOrderFollowup(dbWith({ operator_note: null, callback_at: saved }), {
      ...base, note: "ko'tarmadi", callbackLocal: "2027-01-01T10:10", previous: { note: "", callbackLocal: "2027-01-01T10:10" },
    });
    expect(rpc).toHaveBeenCalledWith("set_order_followup", expect.objectContaining({ p_callback_at: saved }));
  });
});
