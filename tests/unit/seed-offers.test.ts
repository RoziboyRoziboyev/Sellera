import { describe, expect, it, vi } from "vitest";
import {
  applyFunnelOffersSync,
  buildFunnelWritePlan,
  planFunnelOffersSync,
  type DesiredFunnelOffer,
  type ExistingFunnelOffer,
  type FunnelOffersSyncStore,
} from "@/lib/funnel/seed-helpers";

function makeOffersStore(options: {
  existingOffers: ExistingFunnelOffer[];
  ordersByOffer?: Record<string, number>;
  openOrdersByOffer?: Record<string, number>;
}) {
  const ordersByOffer = options.ordersByOffer ?? {};
  const openOrdersByOffer = options.openOrdersByOffer ?? {};

  const store: FunnelOffersSyncStore = {
    listOffers: vi.fn().mockResolvedValue(options.existingOffers),
    countOrdersForOffer: vi
      .fn()
      .mockImplementation(async (_wsId: string, offerId: string) => {
        return ordersByOffer[offerId] ?? 0;
      }),
    countOpenOrdersForOffer: vi
      .fn()
      .mockImplementation(async (_wsId: string, offerId: string) => {
        return openOrdersByOffer[offerId] ?? 0;
      }),
    updateOffer: vi.fn().mockResolvedValue(undefined),
    insertOffer: vi.fn().mockResolvedValue(undefined),
    deleteOffer: vi.fn().mockResolvedValue(undefined),
  };
  return store;
}

const baseDesired: DesiredFunnelOffer[] = [
  {
    title: "1 dona",
    quantity: 1,
    price_tiyin: "19900000",
    badge: null,
    is_default: false,
    sort: 0,
  },
  {
    title: "2 + 1 sovg'a",
    quantity: 3,
    price_tiyin: "39800000",
    badge: "Eng mashhur",
    is_default: true,
    sort: 2,
  },
];

describe("onboard:seller funnel_offers safe sync", () => {
  it("aborts in pre-flight when an omitted offer has existing orders, with zero writes", async () => {
    const store = makeOffersStore({
      existingOffers: [
        {
          id: "offer-1",
          title: "1 dona",
          quantity: 1,
          price_tiyin: "19900000",
          badge: null,
          is_default: false,
          sort: 0,
        },
        {
          id: "offer-2",
          title: "2 dona",
          quantity: 2,
          price_tiyin: "34900000",
          badge: null,
          is_default: false,
          sort: 1,
        },
      ],
      ordersByOffer: { "offer-2": 3 },
    });

    await expect(
      planFunnelOffersSync(store, {
        workspaceId: "ws-1",
        funnelId: "funnel-1",
        desiredOffers: [baseDesired[0]],
      }),
    ).rejects.toThrow(
      "2 dona paketida 3 ta buyurtma bor, uni olib tashlab bo'lmaydi — argumentlarda shu paketni qoldiring",
    );

    expect(store.updateOffer).not.toHaveBeenCalled();
    expect(store.insertOffer).not.toHaveBeenCalled();
    expect(store.deleteOffer).not.toHaveBeenCalled();
  });

  it("deletes omitted offer when it has zero orders", async () => {
    const store = makeOffersStore({
      existingOffers: [
        {
          id: "offer-1",
          title: "1 dona",
          quantity: 1,
          price_tiyin: "19900000",
          badge: null,
          is_default: true,
          sort: 0,
        },
        {
          id: "offer-2",
          title: "2 dona",
          quantity: 2,
          price_tiyin: "34900000",
          badge: null,
          is_default: false,
          sort: 1,
        },
      ],
      ordersByOffer: { "offer-2": 0 },
    });

    const plan = await planFunnelOffersSync(store, {
      workspaceId: "ws-1",
      funnelId: "funnel-1",
      desiredOffers: [
        {
          title: "1 dona",
          quantity: 1,
          price_tiyin: "19900000",
          badge: null,
          is_default: true,
          sort: 0,
        },
      ],
    });

    expect(plan.warnings).toEqual([]);
    expect(plan.toDelete).toEqual([
      { offerId: "offer-2", title: "2 dona", quantity: 2 },
    ]);

    await applyFunnelOffersSync(store, {
      workspaceId: "ws-1",
      funnelId: "funnel-1",
      plan,
    });

    expect(store.deleteOffer).toHaveBeenCalledWith("ws-1", "offer-2");
    expect(store.updateOffer).toHaveBeenCalledWith("ws-1", "offer-1", {
      title: "1 dona",
      price_tiyin: "19900000",
      badge: null,
      is_default: true,
      sort: 0,
    });
  });

  it("warns and updates in-place (preserving offer id) when price changes on offer with open unpaid orders", async () => {
    const store = makeOffersStore({
      existingOffers: [
        {
          id: "offer-1-keep-id",
          title: "1 dona",
          quantity: 1,
          price_tiyin: "19900000",
          badge: null,
          is_default: true,
          sort: 0,
        },
      ],
      openOrdersByOffer: { "offer-1-keep-id": 2 },
    });

    const plan = await planFunnelOffersSync(store, {
      workspaceId: "ws-1",
      funnelId: "funnel-1",
      desiredOffers: [
        {
          title: "1 dona",
          quantity: 1,
          price_tiyin: "21900000",
          badge: null,
          is_default: true,
          sort: 0,
        },
      ],
    });

    expect(plan.warnings).toEqual([
      "⚠️ 1 dona paketida 2 ta ochiq buyurtma eski narxda qoladi; yangi narx faqat yangi lidlarga",
    ]);

    await applyFunnelOffersSync(store, {
      workspaceId: "ws-1",
      funnelId: "funnel-1",
      plan,
    });

    expect(store.updateOffer).toHaveBeenCalledWith(
      "ws-1",
      "offer-1-keep-id",
      {
        title: "1 dona",
        price_tiyin: "21900000",
        badge: null,
        is_default: true,
        sort: 0,
      },
    );
    expect(store.deleteOffer).not.toHaveBeenCalled();
    expect(store.insertOffer).not.toHaveBeenCalled();
  });

  it("aborts in pre-flight when existing funnel has duplicate quantity offers, with zero writes", async () => {
    const store = makeOffersStore({
      existingOffers: [
        {
          id: "offer-dup-a",
          title: "1 dona",
          quantity: 1,
          price_tiyin: "19900000",
          badge: null,
          is_default: false,
          sort: 0,
        },
        {
          id: "offer-dup-b",
          title: "1 dona eski",
          quantity: 1,
          price_tiyin: "18900000",
          badge: null,
          is_default: false,
          sort: 1,
        },
      ],
    });

    await expect(
      planFunnelOffersSync(store, {
        workspaceId: "ws-1",
        funnelId: "funnel-1",
        desiredOffers: [baseDesired[0]],
      }),
    ).rejects.toThrow(/quantity=1/);

    expect(store.updateOffer).not.toHaveBeenCalled();
    expect(store.insertOffer).not.toHaveBeenCalled();
    expect(store.deleteOffer).not.toHaveBeenCalled();
  });

  it("inserts new offer quantity while updating existing offers in-place", async () => {
    const store = makeOffersStore({
      existingOffers: [
        {
          id: "offer-1-id",
          title: "1 dona",
          quantity: 1,
          price_tiyin: "19900000",
          badge: null,
          is_default: true,
          sort: 0,
        },
      ],
    });

    const plan = await planFunnelOffersSync(store, {
      workspaceId: "ws-1",
      funnelId: "funnel-1",
      desiredOffers: baseDesired,
    });

    expect(plan.warnings).toEqual([]);
    expect(store.countOpenOrdersForOffer).not.toHaveBeenCalled();

    await applyFunnelOffersSync(store, {
      workspaceId: "ws-1",
      funnelId: "funnel-1",
      plan,
    });

    expect(store.updateOffer).toHaveBeenCalledWith("ws-1", "offer-1-id", {
      title: "1 dona",
      price_tiyin: "19900000",
      badge: null,
      is_default: false,
      sort: 0,
    });
    expect(store.insertOffer).toHaveBeenCalledWith(
      "ws-1",
      "funnel-1",
      baseDesired[1],
    );
    expect(store.deleteOffer).not.toHaveBeenCalled();
  });

  it("buildFunnelWritePlan updates funnels.updated_at on existing funnel updates", () => {
    const plan = buildFunnelWritePlan({
      existingFunnel: {
        id: "funnel-1",
        workspace_id: "ws-1",
        product_id: "prod-1",
      },
      workspaceId: "ws-1",
      productId: "prod-1",
      slug: "demo-slug",
      status: "active",
      priceTiyin: "19900000",
      oldPriceTiyin: null,
      deliveryFeeTiyin: "0",
      paymentSettings: { methods: ["cod"] },
      defaultContent: {},
      nowIso: "2026-12-13T08:00:00.000Z",
    });

    expect(plan.mode).toBe("update");
    if (plan.mode === "update") {
      expect(plan.payload.updated_at).toBe("2026-12-13T08:00:00.000Z");
    }
  });
});
