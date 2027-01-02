import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireSeller, scheduleAfter, runFastPath, rpc, audit } = vi.hoisted(() => ({
  requireSeller: vi.fn(),
  scheduleAfter: vi.fn((fn: () => unknown) => fn()),
  runFastPath: vi.fn(),
  rpc: vi.fn(),
  audit: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }));
vi.mock("@/lib/db/admin", () => ({ adminDb: () => ({ rpc }) }));
vi.mock("@/lib/admin/audit", () => ({ writeAdminAuditLog: audit }));
vi.mock("@/lib/seller/require-seller", () => ({ requireSeller }));
vi.mock("@/lib/outbox/worker", () => ({
  runOrderOutboxFastPath: runFastPath,
  scheduleAfter,
}));

import { toTashkentLocal } from "@/lib/admin/stats";
import { parseTashkentLocal } from "@/lib/orders/operator-actions";
import {
  applySellerOrderAction,
  saveSellerOrderFollowupAction,
} from "@/lib/seller/actions";
import { getSellerOrderTab, parseSellerOrdersSearchParams } from "@/lib/seller/queries";

const ORDER = "11111111-1111-4111-8111-111111111111";
const WS = "22222222-2222-4222-8222-222222222222";
const base = { orderId: ORDER, orderNumber: 7, expectedStatus: "new", previous: { note: "", callbackLocal: "" } };

beforeEach(() => {
  vi.clearAllMocks();
  requireSeller.mockResolvedValue({ workspaceId: WS, email: "a@b.uz" });
  rpc.mockResolvedValue({
    data: [{ changed: true, from_status: "new", to_status: "confirmed" }],
    error: null,
  });
});

describe("M33 operator amallari", () => {
  it("do'kon faqat sessiyadan olinadi, sahifadagi holat bazaga beriladi", async () => {
    const res = await applySellerOrderAction({
      ...base,
      action: "confirm",
      workspaceId: "begona",
    } as never);
    expect(res).toEqual({ ok: true, changed: true });
    expect(rpc).toHaveBeenCalledWith("apply_operator_action", {
      p_workspace_id: WS,
      p_order_id: ORDER,
      p_action: "confirm",
      p_actor: "seller:a@b.uz",
      p_expected_status: "new",
      p_cancel_reason: null,
    });
    expect(runFastPath).toHaveBeenCalledWith(ORDER);
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it("jo'natildi, yetkazildi, qaytdi ham o'sha RPC orqali; holatsiz so'rov bazaga bormaydi", async () => {
    for (const action of ["ship", "deliver", "return"] as const) {
      await applySellerOrderAction({ ...base, action });
      expect(rpc).toHaveBeenLastCalledWith(
        "apply_operator_action",
        expect.objectContaining({ p_workspace_id: WS, p_action: action }),
      );
    }
    rpc.mockClear();
    expect(
      await applySellerOrderAction({ ...base, action: "ship", expectedStatus: undefined as never }),
    ).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("sababsiz bekor qilish va notanish amal bazaga bormaydi", async () => {
    expect(await applySellerOrderAction({ ...base, action: "cancel" })).toMatchObject({
      ok: false,
      code: "VALIDATION",
    });
    expect(
      await applySellerOrderAction({ ...base, action: "cancel_ask" as never }),
    ).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("PRICE_MISMATCH da ops xabari qo'yiladi va yuboriladi", async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { message: "PRICE_MISMATCH" } })
      .mockResolvedValueOnce({ data: true, error: null });
    expect(await applySellerOrderAction({ ...base, action: "confirm" })).toMatchObject({
      ok: false,
      code: "CONFLICT",
    });
    expect(rpc).toHaveBeenLastCalledWith(
      "enqueue_ops_alert",
      expect.objectContaining({ p_alert: "price_mismatch", p_action: "confirm" }),
    );
    expect(runFastPath).toHaveBeenCalled();
  });

  it("notanish baza xatosi sotuvchiga umumiy matn bilan chiqadi", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockResolvedValue({ data: null, error: { message: "relation secret_x failed" } });
    const res = await applySellerOrderAction({ ...base, action: "confirm" });
    expect(res).toMatchObject({ ok: false, code: "DB_ERROR" });
    expect(JSON.stringify(res)).not.toContain("secret_x");
    spy.mockRestore();
  });
});

describe("M33 izoh va qayta aloqa", () => {
  it("vaqt Toshkent bo'yicha saqlanadi va qaytib o'sha ko'rinadi", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    await saveSellerOrderFollowupAction({
      ...base,
      note: "kechki payt",
      callbackLocal: "2026-12-25T18:00",
    });
    expect(rpc).toHaveBeenCalledWith("save_order_followup", {
      p_workspace_id: WS,
      p_order_id: ORDER,
      p_note: "kechki payt",
      p_callback_at: "2026-12-25T13:00:00.000Z",
      p_prev_note: "",
      p_prev_callback_at: null,
      p_actor: "seller:a@b.uz",
    });
    expect(toTashkentLocal("2026-12-25T13:00:00.000Z")).toBe("2026-12-25T18:00");
  });

  it("bo'sh vaqt null, buzuq vaqt rad", async () => {
    expect(parseTashkentLocal("")).toBeNull();
    expect(parseTashkentLocal("ertaga")).toBeUndefined();
    expect(parseTashkentLocal("2026-13-45T99:00")).toBeUndefined();
    expect(
      await saveSellerOrderFollowupAction({ ...base, note: "", callbackLocal: "ertaga" }),
    ).toMatchObject({ ok: false, code: "VALIDATION" });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("M33 bo'limlar", () => {
  it("holat bo'yicha bitta bo'limga tushadi", () => {
    const tab = (fulfillmentStatus: string, callbackAt: string | null = null) =>
      getSellerOrderTab({ fulfillmentStatus, callbackAt });
    expect(tab("new")).toBe("new");
    expect(tab("new", "2026-12-25T13:00:00Z")).toBe("callback");
    expect(tab("confirmed", "2026-12-25T13:00:00Z")).toBe("confirmed");
    expect(tab("shipped")).toBe("shipped");
    for (const s of ["delivered", "returned", "cancelled"]) expect(tab(s)).toBe("closed");
    expect(parseSellerOrdersSearchParams({ tab: "callback" }).tab).toBe("callback");
    expect(parseSellerOrdersSearchParams({ tab: "xato" }).tab).toBeUndefined();
  });
});
