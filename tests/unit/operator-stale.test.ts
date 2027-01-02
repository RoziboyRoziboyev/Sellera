import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/admin/audit", () => ({ writeAdminAuditLog: vi.fn() }));

import { parseTelegramCallbackData } from "@/app/api/webhooks/telegram/route";
import { applyOperatorAction, saveOrderFollowup } from "@/lib/orders/operator-actions";
import { buildOrderKeyboard } from "@/lib/telegram/render";

const ORDER = "11111111-1111-4111-8111-111111111111";
const base = { workspaceId: "ws", orderId: ORDER, actor: "seller:b@b.uz" };
const rpc = vi.fn();
// Alohida o'qish yo'q: solishtirish baza ichida (0036), `from` chaqirilsa test yiqiladi
const db = { rpc } as unknown as SupabaseClient;

beforeEach(() => rpc.mockReset());

describe("eskirgan sahifadagi amal", () => {
  it("buyurtma o'zgargan: baza changed=false qaytaradi, xato emas", async () => {
    rpc.mockResolvedValue({ data: [{ changed: false, from_status: "confirmed", to_status: "confirmed" }], error: null });
    expect(
      await applyOperatorAction(db, { ...base, action: "cancel", cancelReason: "expensive", expectedVersion: 1 }),
    ).toEqual({ ok: true, changed: false });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("apply_operator_action", expect.objectContaining({ p_expected_version: 1, p_cancel_reason: "expensive" }));
  });

  it("izoh: to'qnashuv CONFLICT bo'lib chiqadi, oldingi qiymatlar bazaga beriladi", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "FOLLOWUP_CONFLICT" } });
    expect(
      await saveOrderFollowup(db, {
        ...base, note: "meniki", callbackLocal: "", previous: { note: "eski", callbackLocal: "2027-01-01T10:10" },
      }),
    ).toMatchObject({ ok: false, code: "CONFLICT" });
    expect(rpc).toHaveBeenCalledWith("save_order_followup", expect.objectContaining({
      p_prev_note: "eski", p_prev_callback_at: "2027-01-01T05:10:00.000Z", p_callback_at: null,
    }));
  });
});

describe("Telegram: tugma karta versiyasini olib yuradi", () => {
  const all = (["new", "confirmed", "shipped"] as const).flatMap((status) =>
    buildOrderKeyboard(ORDER, status, 12).inline_keyboard.flat().map((b) => b.callback_data),
  );

  it("karta → tugma → o'qish: hamma holat tugmasida versiya bor", () => {
    expect(all.length).toBeGreaterThan(6);
    for (const data of all) expect(parseTelegramCallbackData(data), data).toMatchObject({ orderId: ORDER, seenVersion: 12 });
    expect(parseTelegramCallbackData(`cxr:${ORDER}:no_answer:v3`)).toEqual({ kind: "cancel_reason", orderId: ORDER, reason: "no_answer", seenVersion: 3 });
    // 64 baytlik chegara eng uzun tugmada ham
    expect(Buffer.byteLength(`cxr:${ORDER}:no_answer:v999999999`)).toBeLessThanOrEqual(64);
  });

  it("M62 dan oldingi tugma o'qiladi, lekin versiyasiz; buzuq belgi rad", () => {
    expect(parseTelegramCallbackData(`cancel:${ORDER}`)).toEqual({ kind: "cancel", orderId: ORDER });
    expect(parseTelegramCallbackData(`cxr:${ORDER}:no_answer`)).toEqual({ kind: "cancel_reason", orderId: ORDER, reason: "no_answer" });
    for (const bad of ["x", "v", "v-1", "v1.5", "1"]) expect(parseTelegramCallbackData(`cancel:${ORDER}:${bad}`), bad).toBeNull();
  });
});
