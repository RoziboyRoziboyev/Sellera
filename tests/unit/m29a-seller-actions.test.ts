import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockRequireSeller,
  mockHitPostgresRateLimit,
  mockRegenerateTelegramCode,
  mockDisconnectTelegramGroup,
  mockEnqueueTelegramTestMessage,
  mockSaveSellerMetaIntegration,
  mockSaveMetaTestEventCode,
  mockUpdateOrderAddress,
  mockRunOrderOutboxFastPath,
  mockScheduleAfter,
  mockRevalidatePath,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockRequireSeller: vi.fn(),
  mockHitPostgresRateLimit: vi.fn(),
  mockRegenerateTelegramCode: vi.fn(),
  mockDisconnectTelegramGroup: vi.fn(),
  mockEnqueueTelegramTestMessage: vi.fn(),
  mockSaveSellerMetaIntegration: vi.fn(),
  mockSaveMetaTestEventCode: vi.fn(),
  mockUpdateOrderAddress: vi.fn(),
  mockRunOrderOutboxFastPath: vi.fn(),
  mockScheduleAfter: vi.fn((fn: () => unknown) => fn()),
  mockRevalidatePath: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: mockRevalidatePath,
  updateTag: mockUpdateTag,
}));
vi.mock("@/lib/db/admin", () => ({
  adminDb: () => ({}),
}));
vi.mock("@/lib/seller/require-seller", () => ({
  requireSeller: mockRequireSeller,
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true })),
  hitPostgresRateLimit: mockHitPostgresRateLimit,
}));
vi.mock("@/lib/integrations/telegram-connect", () => ({
  regenerateTelegramCode: mockRegenerateTelegramCode,
  disconnectTelegramGroup: mockDisconnectTelegramGroup,
  enqueueTelegramTestMessage: mockEnqueueTelegramTestMessage,
}));
vi.mock("@/lib/integrations/meta-connect-service", () => ({
  saveSellerMetaIntegration: mockSaveSellerMetaIntegration,
  saveMetaTestEventCode: mockSaveMetaTestEventCode,
}));
vi.mock("@/lib/orders/address", () => ({
  updateOrderAddress: mockUpdateOrderAddress,
}));
vi.mock("@/lib/outbox/worker", () => ({
  runOrderOutboxFastPath: mockRunOrderOutboxFastPath,
  scheduleAfter: mockScheduleAfter,
}));

import {
  disconnectSellerTelegramAction,
  regenerateSellerTelegramCodeAction,
  saveSellerMetaFromKabinetAction,
  saveSellerMetaTestCodeAction,
  sendSellerTelegramTestAction,
  updateSellerOrderAddressAction,
} from "@/lib/seller/actions";

const SESSION_WS = "11111111-1111-4111-8111-111111111111";
const FOREIGN_WS = "99999999-9999-4999-8999-999999999999";
const ORDER_ID = "22222222-2222-4222-8222-222222222222";

describe("M29 PR-A: Seller server actions security & side effects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequireSeller.mockResolvedValue({
      userId: "u-1",
      email: "sotuvchi@shop.uz",
      workspaceId: SESSION_WS,
      workspaceName: "Test Shop",
      workspaceSlug: "test-shop",
      role: "viewer",
      mustChangePassword: false,
      telegramConnected: true,
      telegramChatLast4: "1234",
    });
    mockHitPostgresRateLimit.mockResolvedValue(true);
  });

  it("ignores foreign workspaceId/integrationId and passes only session.workspaceId for all 6 actions", async () => {
    mockRegenerateTelegramCode.mockResolvedValue({
      ok: true,
      slug: "test-shop",
      connectCode: "NEW-1",
      updatedAt: "2026-12-22T10:00:00Z",
    });
    mockDisconnectTelegramGroup.mockResolvedValue({
      ok: true,
      slug: "test-shop",
      connectCode: "NEW-2",
      updatedAt: "2026-12-22T10:00:00Z",
    });
    mockEnqueueTelegramTestMessage.mockResolvedValue({
      ok: true,
      dedupeKey: "tg:test:1",
    });
    mockSaveSellerMetaIntegration.mockResolvedValue({
      ok: true,
      slug: "test-shop",
      funnelSlugs: ["f-1", "f-2"],
      pixelId: "123456789012345",
      hasSecret: true,
      currency: "UZS",
      usdRateUzs: null,
    });
    mockSaveMetaTestEventCode.mockResolvedValue({
      ok: true,
      testEventCode: "TEST1",
      testEventUntil: "2026-12-22T11:00:00Z",
    });
    mockUpdateOrderAddress.mockResolvedValue({
      ok: true,
      changed: true,
      fields: ["region"],
      updatedAt: "2026-12-22T10:00:00Z",
    });

    await (regenerateSellerTelegramCodeAction as (x?: unknown) => Promise<unknown>)({
      workspaceId: FOREIGN_WS,
      integrationId: "int-foreign",
    });
    expect(mockRegenerateTelegramCode).toHaveBeenCalledWith(
      expect.anything(),
      "seller:sotuvchi@shop.uz",
      SESSION_WS,
    );

    await (disconnectSellerTelegramAction as (x?: unknown) => Promise<unknown>)({
      workspaceId: FOREIGN_WS,
    });
    expect(mockDisconnectTelegramGroup).toHaveBeenCalledWith(
      expect.anything(),
      "seller:sotuvchi@shop.uz",
      SESSION_WS,
    );

    await (sendSellerTelegramTestAction as (x?: unknown) => Promise<unknown>)({
      workspaceId: FOREIGN_WS,
    });
    expect(mockEnqueueTelegramTestMessage).toHaveBeenCalledWith(
      expect.anything(),
      "seller:sotuvchi@shop.uz",
      SESSION_WS,
    );

    await saveSellerMetaFromKabinetAction({
      workspaceId: FOREIGN_WS,
      integrationId: "int-foreign",
      meta: { pixelId: "123456789012345", currency: "UZS", capiToken: "" },
    } as never);
    expect(mockSaveSellerMetaIntegration).toHaveBeenCalledWith(
      expect.anything(),
      "seller:sotuvchi@shop.uz",
      expect.objectContaining({ workspaceId: SESSION_WS, auditMode: "seller" }),
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("funnel:f-1");
    expect(mockUpdateTag).toHaveBeenCalledWith("funnel:f-2");

    await saveSellerMetaTestCodeAction({
      workspaceId: FOREIGN_WS,
      integrationId: "int-foreign",
      testEventCode: "TEST1",
    } as never);
    expect(mockSaveMetaTestEventCode).toHaveBeenCalledWith(
      expect.anything(),
      "seller:sotuvchi@shop.uz",
      { workspaceId: SESSION_WS, testEventCode: "TEST1" },
    );

    await updateSellerOrderAddressAction({
      workspaceId: FOREIGN_WS,
      orderId: ORDER_ID,
      orderNumber: 1001,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      expectedUpdatedAt: "2026-12-22T09:00:00Z",
    } as never);
    expect(mockUpdateOrderAddress).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workspaceId: SESSION_WS,
        actor: "seller:sotuvchi@shop.uz",
        auditActorEmail: "seller:sotuvchi@shop.uz",
      }),
    );
    expect(mockRunOrderOutboxFastPath).toHaveBeenCalledWith(ORDER_ID);
    expect(mockRevalidatePath).toHaveBeenCalledWith("/admin/orders/1001");
    expect(mockRevalidatePath).toHaveBeenCalledWith("/kabinet/buyurtmalar/1001");
  });

  it("redirects and calls no service when mustChangePassword=true", async () => {
    mockRequireSeller.mockRejectedValue(new Error("REDIRECT:/kabinet/parol"));

    await expect(regenerateSellerTelegramCodeAction()).rejects.toThrow(
      "REDIRECT:/kabinet/parol",
    );
    await expect(disconnectSellerTelegramAction()).rejects.toThrow(
      "REDIRECT:/kabinet/parol",
    );
    await expect(sendSellerTelegramTestAction()).rejects.toThrow(
      "REDIRECT:/kabinet/parol",
    );
    await expect(
      saveSellerMetaFromKabinetAction({
        meta: { pixelId: "123456789012345", currency: "UZS", capiToken: "" },
      }),
    ).rejects.toThrow("REDIRECT:/kabinet/parol");
    await expect(
      saveSellerMetaTestCodeAction({ testEventCode: "TEST1" }),
    ).rejects.toThrow("REDIRECT:/kabinet/parol");
    await expect(
      updateSellerOrderAddressAction({
        orderId: ORDER_ID,
        orderNumber: 1001,
        region: "Toshkent shahri",
        district: "Chilonzor tumani",
        expectedUpdatedAt: "2026-12-22T09:00:00Z",
      }),
    ).rejects.toThrow("REDIRECT:/kabinet/parol");

    expect(mockRegenerateTelegramCode).not.toHaveBeenCalled();
    expect(mockDisconnectTelegramGroup).not.toHaveBeenCalled();
    expect(mockEnqueueTelegramTestMessage).not.toHaveBeenCalled();
    expect(mockSaveSellerMetaIntegration).not.toHaveBeenCalled();
    expect(mockSaveMetaTestEventCode).not.toHaveBeenCalled();
    expect(mockUpdateOrderAddress).not.toHaveBeenCalled();
  });

  it("blocks without calling service when rate limit returns false", async () => {
    mockHitPostgresRateLimit.mockResolvedValue(false);

    const r1 = await regenerateSellerTelegramCodeAction();
    const r2 = await saveSellerMetaFromKabinetAction({
      meta: { pixelId: "123456789012345", currency: "UZS", capiToken: "" },
    });
    const r3 = await saveSellerMetaTestCodeAction({ testEventCode: "TEST1" });

    expect(r1.ok).toBe(false);
    expect(r2.ok).toBe(false);
    expect(r3.ok).toBe(false);
    expect(mockRegenerateTelegramCode).not.toHaveBeenCalled();
    expect(mockSaveSellerMetaIntegration).not.toHaveBeenCalled();
    expect(mockSaveMetaTestEventCode).not.toHaveBeenCalled();
  });

  it("returns generic localized message to seller on DB_ERROR without leaking raw SQL", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockUpdateOrderAddress.mockResolvedValue({
      ok: false,
      code: "DB_ERROR",
      error: "relation secret_table does not exist",
    });

    const res = await updateSellerOrderAddressAction({
      orderId: ORDER_ID,
      orderNumber: 1001,
      region: "Toshkent shahri",
      district: "Chilonzor tumani",
      expectedUpdatedAt: "2026-12-22T09:00:00Z",
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("DB_ERROR");
      expect(res.error).not.toContain("secret_table");
    }
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });
});
