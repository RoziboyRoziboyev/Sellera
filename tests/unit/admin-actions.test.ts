import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireAdminMock,
  updateTagMock,
  revalidatePathMock,
  adminDbMock,
  createSellerMock,
  updateSellerNameMock,
  createFunnelWithProductMock,
  updateFunnelSettingsMock,
  updateFunnelContentMock,
  changeFunnelStatusMock,
} = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  updateTagMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  adminDbMock: vi.fn(() => ({})),
  createSellerMock: vi.fn(),
  updateSellerNameMock: vi.fn(),
  createFunnelWithProductMock: vi.fn(),
  updateFunnelSettingsMock: vi.fn(),
  updateFunnelContentMock: vi.fn(),
  changeFunnelStatusMock: vi.fn(),
}));

vi.mock("next/cache", () => ({
  updateTag: updateTagMock,
  revalidatePath: revalidatePathMock,
  revalidateTag: vi.fn(),
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: adminDbMock,
}));

vi.mock("@/lib/admin/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("@/lib/admin/mutations", () => ({
  createSeller: createSellerMock,
  updateSellerName: updateSellerNameMock,
  createFunnelWithProduct: createFunnelWithProductMock,
  updateFunnelSettings: updateFunnelSettingsMock,
  updateFunnelContent: updateFunnelContentMock,
  changeFunnelStatus: changeFunnelStatusMock,
}));

import {
  changeFunnelStatusAction,
  createFunnelAction,
  createSellerAction,
  updateFunnelContentAction,
  updateFunnelSettingsAction,
  updateSellerNameAction,
} from "@/lib/admin/actions";

describe("admin server actions protection & cache invalidation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects all 6 server actions when requireAdmin fails (never writes to DB)", async () => {
    requireAdminMock.mockRejectedValue(new Error("UNAUTHORIZED"));

    await expect(
      createSellerAction({ name: "Test", slug: "test-shop" }),
    ).rejects.toThrow("UNAUTHORIZED");
    await expect(
      updateSellerNameAction({
        workspaceId: "w1",
        slug: "test-shop",
        name: "Test 2",
        expectedUpdatedAt: "2026-12-13T00:00:00Z",
      }),
    ).rejects.toThrow("UNAUTHORIZED");
    await expect(
      createFunnelAction({
        workspaceId: "w1",
        sellerSlug: "test-shop",
        settings: {} as never,
      }),
    ).rejects.toThrow("UNAUTHORIZED");
    await expect(
      updateFunnelSettingsAction({
        workspaceId: "w1",
        funnelId: "f1",
        expectedUpdatedAt: "2026-12-13T00:00:00Z",
        settings: {} as never,
      }),
    ).rejects.toThrow("UNAUTHORIZED");
    await expect(
      updateFunnelContentAction({
        workspaceId: "w1",
        funnelId: "f1",
        slug: "f1",
        expectedUpdatedAt: "2026-12-13T00:00:00Z",
        content: {} as never,
      }),
    ).rejects.toThrow("UNAUTHORIZED");
    await expect(
      changeFunnelStatusAction({
        workspaceId: "w1",
        funnelId: "f1",
        expectedUpdatedAt: "2026-12-13T00:00:00Z",
        nextStatus: "active",
      }),
    ).rejects.toThrow("UNAUTHORIZED");

    // Har bir action requireAdmin() ni argumentlarsiz (E2E bypass'siz) chaqirgan bo'lishi shart
    expect(requireAdminMock).toHaveBeenCalledTimes(6);
    for (const call of requireAdminMock.mock.calls) {
      expect(call).toEqual([]);
    }
    expect(createSellerMock).not.toHaveBeenCalled();
    expect(updateFunnelSettingsMock).not.toHaveBeenCalled();
  });

  it("invalidates both old and new funnel cache tags via updateTag on draft slug rename", async () => {
    requireAdminMock.mockResolvedValue({
      id: "u1",
      email: "founder@sellera.uz",
    });
    updateFunnelSettingsMock.mockResolvedValue({
      ok: true,
      funnelId: "f1",
      oldSlug: "eski-slug",
      newSlug: "yangi-slug",
      updatedAt: "2026-12-13T07:00:00.123456+00:00",
    });

    const res = await updateFunnelSettingsAction({
      workspaceId: "w1",
      funnelId: "f1",
      sellerSlug: "demo",
      expectedUpdatedAt: "2026-12-13T06:00:00.123456+00:00",
      settings: {} as never,
    });

    expect(res.ok).toBe(true);
    expect(updateTagMock).toHaveBeenCalledWith("funnel:eski-slug");
    expect(updateTagMock).toHaveBeenCalledWith("funnel:yangi-slug");
  });

  it("converts Toshkent countdown local time to UTC ISO before saving content", async () => {
    requireAdminMock.mockResolvedValue({
      id: "u1",
      email: "founder@sellera.uz",
    });
    updateFunnelContentMock.mockResolvedValue({
      ok: true,
      funnelId: "f1",
      slug: "demo-f",
      updatedAt: "2026-12-13T07:00:00.000Z",
    });

    const res = await updateFunnelContentAction({
      workspaceId: "w1",
      funnelId: "f1",
      slug: "demo-f",
      expectedUpdatedAt: "2026-12-13T06:00:00.000Z",
      content: {
        shopName: "Demo",
        headline: "Sarlavha",
        subheadline: "",
        images: ["https://cdn.example/1.jpg"],
        videoUrl: null,
        countdownEnabled: true,
        countdownEndsAtLocal: "2026-12-13T18:00",
        stockBadgeEnabled: false,
        benefits: [],
        reviews: [],
        faq: [],
        ctaText: "Buyurtma berish",
        deliveryInfo: "",
        privacyUrl: "/maxfiylik",
      },
    });

    expect(res.ok).toBe(true);
    expect(updateFunnelContentMock).toHaveBeenCalledWith(
      expect.anything(),
      "founder@sellera.uz",
      expect.objectContaining({
        rawContent: expect.objectContaining({
          countdown: {
            enabled: true,
            endsAt: "2026-12-13T13:00:00.000Z",
          },
        }),
      }),
    );
    expect(updateTagMock).toHaveBeenCalledWith("funnel:demo-f");
  });
});
