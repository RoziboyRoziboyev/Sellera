import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isValidRegionDistrict } from "@/config/regions";
import { updateOrderAddress } from "@/lib/admin/mutations";
import { extractAllowedAddressFields } from "@/lib/admin/queries";
import {
  renderOrderMessage,
  type RenderOrderMessageInput,
} from "@/lib/telegram/render";

const WS_ID = "22222222-2222-4222-8222-222222222222";
const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const RAW_TS = "2026-12-22T10:54:11.613058+05:00";

function createMockDb(
  rpcImpl: (fn: string, params: Record<string, unknown>) => Promise<{
    data: unknown;
    error: { message: string } | null;
  }>,
) {
  const rpcCalls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  const auditInserts: Array<Record<string, unknown>> = [];

  const db = {
    rpc: async (fn: string, params: Record<string, unknown>) => {
      rpcCalls.push({ fn, params });
      return rpcImpl(fn, params);
    },
    from: (table: string) => {
      if (table === "admin_audit_log") {
        return {
          insert: async (payload: Record<string, unknown>) => {
            auditInserts.push(payload);
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return {
    db: db as unknown as SupabaseClient,
    rpcCalls,
    auditInserts,
  };
}

function baseOrder(
  overrides: Partial<RenderOrderMessageInput> = {},
): RenderOrderMessageInput {
  return {
    orderId: ORDER_ID,
    orderNumber: 1099,
    stage: "placed",
    paymentStatus: "unpaid",
    fulfillmentStatus: "new",
    statusVersion: 0,
    paymentMethod: "cod",
    customerName: "Alisher",
    customerPhone: "998901234567",
    productTitle: "Aqlli soat",
    offerTitle: "1 dona",
    totalTiyin: "23000000",
    region: null,
    district: null,
    address: null,
    customerComment: null,
    createdAt: "2026-12-22T08:00:00.000Z",
    ...overrides,
  };
}

describe("M27 — isValidRegionDistrict", () => {
  it("accepts valid region+district pairs and rejects mismatched/invalid ones", () => {
    expect(isValidRegionDistrict("Toshkent shahri", "Chilonzor tumani")).toBe(
      true,
    );
    expect(
      isValidRegionDistrict("  Samarqand viloyati ", " Urgut tumani  "),
    ).toBe(true);
    expect(isValidRegionDistrict("Toshkent shahri", "Asaka tumani")).toBe(false);
    expect(isValidRegionDistrict("Noma'lum viloyat", "Chilonzor tumani")).toBe(
      false,
    );
    expect(isValidRegionDistrict("Toshkent shahri", "Mavjud emas")).toBe(false);
    expect(isValidRegionDistrict("", "Chilonzor tumani")).toBe(false);
    expect(isValidRegionDistrict("Toshkent shahri", "   ")).toBe(false);
  });
});

describe("M27 — updateOrderAddress", () => {
  it("passes raw expectedUpdatedAt with microseconds unchanged, sets p_actor, trims inputs, and writes PII-free audit", async () => {
    const newTs = "2026-12-22T10:55:02.987654+05:00";
    const { db, rpcCalls, auditInserts } = createMockDb(async () => ({
      data: [
        {
          changed: true,
          changed_fields: ["region", "district", "address", "comment"],
          updated_at: newTs,
        },
      ],
      error: null,
    }));

    const res = await updateOrderAddress(db, {
      workspaceId: WS_ID,
      orderId: ORDER_ID,
      region: "  Toshkent shahri  ",
      district: "  Chilonzor tumani  ",
      address: "  Maxfiy Ko'cha 15  ",
      comment: "  Maxfiy Izoh  ",
      expectedUpdatedAt: RAW_TS,
      adminEmail: "owner@sellera.uz",
    });

    expect(res).toEqual({
      ok: true,
      changed: true,
      fields: ["region", "district", "address", "comment"],
      updatedAt: newTs,
    });

    expect(rpcCalls).toEqual([
      {
        fn: "update_order_address",
        params: {
          p_workspace_id: WS_ID,
          p_order_id: ORDER_ID,
          p_region: "Toshkent shahri",
          p_district: "Chilonzor tumani",
          p_address: "Maxfiy Ko'cha 15",
          p_comment: "Maxfiy Izoh",
          p_expected_updated_at: RAW_TS,
          p_actor: "admin:owner@sellera.uz",
        },
      },
    ]);

    expect(auditInserts).toHaveLength(1);
    expect(auditInserts[0]).toMatchObject({
      actor_email: "owner@sellera.uz",
      action: "order.address.update",
      entity_type: "order",
      entity_id: ORDER_ID,
      workspace_id: WS_ID,
      before: null,
      after: { fields: ["region", "district", "address", "comment"] },
    });
    const serializedAudit = JSON.stringify(auditInserts[0]);
    expect(serializedAudit).not.toContain("Maxfiy");
    expect(serializedAudit).not.toContain("Chilonzor");
    expect(serializedAudit).not.toContain("Toshkent");
  });

  it("normalizes empty whitespace address/comment to null and skips audit when changed=false", async () => {
    const { db, rpcCalls, auditInserts } = createMockDb(async () => ({
      data: [{ changed: false, changed_fields: [], updated_at: RAW_TS }],
      error: null,
    }));

    const res = await updateOrderAddress(db, {
      workspaceId: WS_ID,
      orderId: ORDER_ID,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      address: "   ",
      comment: "",
      expectedUpdatedAt: RAW_TS,
      adminEmail: "owner@sellera.uz",
    });

    expect(res).toEqual({
      ok: true,
      changed: false,
      fields: [],
      updatedAt: RAW_TS,
    });
    expect(rpcCalls[0]?.params.p_address).toBeNull();
    expect(rpcCalls[0]?.params.p_comment).toBeNull();
    expect(auditInserts).toHaveLength(0);
  });

  it("rejects invalid region/district, >500 chars, and empty expectedUpdatedAt without calling RPC", async () => {
    const { db, rpcCalls } = createMockDb(async () => ({
      data: [],
      error: null,
    }));

    const badPair = await updateOrderAddress(db, {
      workspaceId: WS_ID,
      orderId: ORDER_ID,
      region: "Toshkent shahri",
      district: "Urgut tumani",
      expectedUpdatedAt: RAW_TS,
      adminEmail: "owner@sellera.uz",
    });
    expect(badPair.ok).toBe(false);
    if (!badPair.ok) expect(badPair.code).toBe("VALIDATION");

    const longAddr = await updateOrderAddress(db, {
      workspaceId: WS_ID,
      orderId: ORDER_ID,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      address: "a".repeat(501),
      expectedUpdatedAt: RAW_TS,
      adminEmail: "owner@sellera.uz",
    });
    expect(longAddr.ok).toBe(false);
    if (!longAddr.ok) expect(longAddr.code).toBe("VALIDATION");

    const longComment = await updateOrderAddress(db, {
      workspaceId: WS_ID,
      orderId: ORDER_ID,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      comment: "b".repeat(501),
      expectedUpdatedAt: RAW_TS,
      adminEmail: "owner@sellera.uz",
    });
    expect(longComment.ok).toBe(false);
    if (!longComment.ok) expect(longComment.code).toBe("VALIDATION");

    const emptyTs = await updateOrderAddress(db, {
      workspaceId: WS_ID,
      orderId: ORDER_ID,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      expectedUpdatedAt: "   ",
      adminEmail: "owner@sellera.uz",
    });
    expect(emptyTs.ok).toBe(false);
    if (!emptyTs.ok) expect(emptyTs.code).toBe("CONFLICT");

    expect(rpcCalls).toHaveLength(0);
  });

  it("maps all RPC error codes cleanly", async () => {
    const cases: Array<{
      rpcError: string;
      expectedCode: string;
      expectedText: string;
    }> = [
      {
        rpcError: "STALE_ORDER",
        expectedCode: "CONFLICT",
        expectedText: "Buyurtma o'zgargan, sahifani yangilang",
      },
      {
        rpcError: "ORDER_NOT_FOUND",
        expectedCode: "NOT_FOUND",
        expectedText: "Buyurtma topilmadi",
      },
      {
        rpcError: "CUSTOMER_ERASED",
        expectedCode: "VALIDATION",
        expectedText: "O'chirilgan mijoz",
      },
      {
        rpcError: "INVALID_TRANSITION",
        expectedCode: "CONFLICT",
        expectedText: "Bu holatdagi buyurtma",
      },
      {
        rpcError: "INVALID_ADDRESS",
        expectedCode: "VALIDATION",
        expectedText: "Manzil ma'lumotlari noto'g'ri",
      },
    ];

    for (const c of cases) {
      const { db } = createMockDb(async () => ({
        data: null,
        error: { message: c.rpcError },
      }));
      const res = await updateOrderAddress(db, {
        workspaceId: WS_ID,
        orderId: ORDER_ID,
        region: "Toshkent shahri",
        district: "Chilonzor tumani",
        expectedUpdatedAt: RAW_TS,
        adminEmail: "owner@sellera.uz",
      });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe(c.expectedCode);
        expect(res.error).toContain(c.expectedText);
      }
    }
  });

  it("extractAllowedAddressFields drops unexpected keys/values", () => {
    expect(
      extractAllowedAddressFields({
        fields: ["region", "secret", "comment", 123, "address"],
        rawAddress: "should not leak",
      }),
    ).toEqual(["region", "comment", "address"]);
    expect(extractAllowedAddressFields({ fields: ["unknown"] })).toBeUndefined();
    expect(extractAllowedAddressFields(null)).toBeUndefined();
  });
});

describe("M27 — Telegram render for missing address", () => {
  it("shows '📍 Manzil kiritilmagan' on open placed orders without region/district and never mentions panel", () => {
    const placedNew = renderOrderMessage(
      baseOrder({ stage: "placed", fulfillmentStatus: "new" }),
    );
    expect(placedNew.text).toContain("📍 Manzil kiritilmagan");
    expect(placedNew.text.toLowerCase()).not.toContain("panelda kiriting");

    const placedConfPartial = renderOrderMessage(
      baseOrder({
        stage: "placed",
        fulfillmentStatus: "confirmed",
        region: "Toshkent shahri",
        district: null,
      }),
    );
    expect(placedConfPartial.text).toContain("📍 Manzil kiritilmagan");
  });

  it("shows full address line when region and district are present", () => {
    const msg = renderOrderMessage(
      baseOrder({
        stage: "placed",
        fulfillmentStatus: "confirmed",
        region: "Toshkent shahri",
        district: "Chilonzor tumani",
        address: "10-kvartal",
        customerComment: "Qo'ng'iroq qiling",
      }),
    );
    expect(msg.text).toContain("📍 Toshkent shahri, Chilonzor tumani, 10-kvartal");
    expect(msg.text).toContain("💬 Qo'ng'iroq qiling");
    expect(msg.text).not.toContain("Manzil kiritilmagan");
  });

  it("does not show missing address line on shipped, lead_captured, or erased orders", () => {
    const shipped = renderOrderMessage(
      baseOrder({ stage: "placed", fulfillmentStatus: "shipped" }),
    );
    expect(shipped.text).not.toContain("📍");

    const lead = renderOrderMessage(
      baseOrder({ stage: "lead_captured", fulfillmentStatus: "new" }),
    );
    expect(lead.text).not.toContain("📍");

    const erased = renderOrderMessage(
      baseOrder({
        stage: "placed",
        fulfillmentStatus: "confirmed",
        customerPhone: "000000000000",
      }),
    );
    expect(erased.text).not.toContain("Manzil kiritilmagan");
  });
});
