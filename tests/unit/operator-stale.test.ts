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
  it("holat o'zgargan: baza changed=false qaytaradi, xato emas", async () => {
    rpc.mockResolvedValue({ data: [{ changed: false, from_status: "confirmed", to_status: "confirmed" }], error: null });
    expect(
      await applyOperatorAction(db, { ...base, action: "cancel", cancelReason: "expensive", expectedStatus: "new" }),
    ).toEqual({ ok: true, changed: false });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("apply_operator_action", expect.objectContaining({ p_expected_status: "new", p_cancel_reason: "expensive" }));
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

describe("Telegram: bekor tugmasi karta holatini olib yuradi", () => {
  const data = (status: "new" | "confirmed") =>
    buildOrderKeyboard(ORDER, status).inline_keyboard.flat().map((b) => b.callback_data).find((d) => d.startsWith("cancel"));

  it("karta → tugma → o'qish", () => {
    expect(parseTelegramCallbackData(data("new"))).toEqual({ kind: "cancel", orderId: ORDER, seenStatus: "new" });
    expect(parseTelegramCallbackData(data("confirmed"))).toEqual({ kind: "cancel", orderId: ORDER, seenStatus: "confirmed" });
    expect(parseTelegramCallbackData(`cxr:${ORDER}:no_answer:c`)).toMatchObject({ reason: "no_answer", seenStatus: "confirmed" });
  });

  it("eski kartadagi tugma ham ishlaydi, notanish belgi rad", () => {
    expect(parseTelegramCallbackData(`cancel:${ORDER}`)).toEqual({ kind: "cancel", orderId: ORDER });
    expect(parseTelegramCallbackData(`cxr:${ORDER}:no_answer`)).toEqual({ kind: "cancel_reason", orderId: ORDER, reason: "no_answer" });
    expect(parseTelegramCallbackData(`cancel:${ORDER}:x`)).toBeNull();
  });
});
