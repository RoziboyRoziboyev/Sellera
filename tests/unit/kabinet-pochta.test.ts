import { describe, expect, it, vi } from "vitest";
import { getSellerPochtaButton } from "@/lib/integrations/oson-pochta-shipments";
import { cancelSellerShipment, requestSellerShipment } from "@/lib/orders/pochta-actions";
import { buildOrderKeyboard } from "@/lib/telegram/render";
import type { FulfillmentStatus } from "@/lib/orders/transitions";

const ORDER = "11111111-1111-4111-8111-111111111111";

function makeDb(order: unknown, rpcResult: unknown = { data: [{ changed: true }], error: null }) {
  const rpc = vi.fn(async () => rpcResult);
  const filters: unknown[][] = [];
  const from = (table: string) => {
    const q = {
      select: () => q,
      eq: (...args: unknown[]) => {
        filters.push([table, ...args]);
        return q;
      },
      maybeSingle: async () => ({ data: order, error: null }),
      then: (ok: (v: unknown) => unknown) =>
        ok({
          data: [
            { id: 7, region_id: 1, region_name: "Toshkent shahri", name_uz: "Chilonzor tumani", active: true },
          ],
          error: null,
        }),
    };
    return q;
  };
  return { db: { rpc, from } as never, rpc, filters };
}

const target = { workspaceId: "ws", orderId: ORDER, actor: "seller:a@b.uz" };

describe("kabinetdagi pochta tugmasi", () => {
  it("Telegram klaviaturasi bilan har holatda bir xil", () => {
    const statuses: FulfillmentStatus[] = ["new", "confirmed", "shipped", "delivered", "returned", "cancelled"];
    const states = [null, "creating", "active", "failed", "cancelled"] as const;
    for (const fulfillmentStatus of statuses)
      for (const state of states)
        for (const pochtaStatus of [null, "created", "in_transit"])
          for (const isTest of [true, false])
            for (const connected of [true, false])
              for (const cancelPending of [true, false]) {
                // Posilka yo'lda, buyurtma hali "confirmed": Telegram bu oraliqda "Pochtaga berish" ni
                // ko'rsatadi (RPC baribir rad etadi), kabinet ko'rsatmaydi.
                if (fulfillmentStatus === "confirmed" && state === "active" && pochtaStatus === "in_transit" && !isTest)
                  continue;
                const context = { connected, testMode: isTest, cancelPending };
                const shipment = state ? { state, pochtaStatus, isTest } : null;
                const button = getSellerPochtaButton({ context, shipment, fulfillmentStatus });
                const tg = JSON.stringify(
                  buildOrderKeyboard(ORDER, fulfillmentStatus, 0, {
                    pochta: {
                      ...context,
                      autoDeliver: false,
                      shipment: shipment && { ...shipment, id: "s", tracking: null, errorCode: null },
                    },
                  }),
                );
                const label = JSON.stringify({ fulfillmentStatus, state, pochtaStatus, isTest, connected, cancelPending });
                expect(button?.action === "cancel", label).toBe(tg.includes("pcancel:"));
                expect(button?.action === "send" || button?.action === "retry", label).toBe(
                  tg.includes('"pochta:'),
                );
              }
    expect(getSellerPochtaButton({ context: null, shipment: null, fulfillmentStatus: "confirmed" })).toBeNull();
  });

  it("jo'natma so'rovi do'kon filtri va mos tuman bilan ketadi", async () => {
    const { db, rpc, filters } = makeDb({ region: "Toshkent shahri", district: "Chilonzor tumani" });
    expect(await requestSellerShipment(db, target)).toEqual({ ok: true, changed: true });
    expect(filters).toContainEqual(["orders", "workspace_id", "ws"]);
    expect(rpc).toHaveBeenCalledWith(
      "request_pochta_shipment",
      expect.objectContaining({ p_workspace_id: "ws", p_district_id: 7, p_actor: "seller:a@b.uz" }),
    );
  });

  it("manzilsiz, begona yoki tumani topilmagan buyurtma bazaga so'rov yubormaydi", async () => {
    for (const [order, text] of [
      [null, "topilmadi"],
      [{ region: null, district: null }, "viloyat"],
      [{ region: "Toshkent shahri", district: "Yo'q tuman" }, "ro'yxatida"],
    ] as const) {
      const { db, rpc } = makeDb(order);
      const res = await requestSellerShipment(db, target);
      expect(res.ok ? "" : res.error).toContain(text);
      expect(rpc).not.toHaveBeenCalled();
    }
  });

  it("baza xatolari tushunarli matn bilan", async () => {
    const { db } = makeDb(null, { data: null, error: { message: "SHIPMENT_NOT_CANCELLABLE" } });
    expect(await cancelSellerShipment(db, target)).toMatchObject({ ok: false, code: "CONFLICT" });
  });
});
