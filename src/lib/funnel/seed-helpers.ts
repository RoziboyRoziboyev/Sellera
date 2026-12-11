export interface PilotProductStore {
  updateProduct(
    productId: string,
    workspaceId: string,
    patch: { name: string; mxik_code: string | null },
  ): Promise<{ id: string }>;
  insertProduct(input: {
    workspace_id: string;
    name: string;
    mxik_code: string | null;
  }): Promise<{ id: string }>;
}

export interface ExistingFunnelRef {
  id: string;
  workspace_id: string;
  product_id: string | null;
}

/**
 * Voronka allaqachon mavjud bo'lsa, uning product_id sini qayta ishlatadi
 * (nom va mxik_code ni yangilaydi); yangi products qatori yaratmaydi.
 */
export async function upsertPilotProduct(
  store: PilotProductStore,
  input: {
    workspaceId: string;
    existingProductId: string | null | undefined;
    name: string;
    mxikCode: string | null;
  },
): Promise<{ id: string; reused: boolean }> {
  if (input.existingProductId) {
    const updated = await store.updateProduct(
      input.existingProductId,
      input.workspaceId,
      {
        name: input.name,
        mxik_code: input.mxikCode,
      },
    );
    return { id: updated.id, reused: true };
  }

  const inserted = await store.insertProduct({
    workspace_id: input.workspaceId,
    name: input.name,
    mxik_code: input.mxikCode,
  });
  return { id: inserted.id, reused: false };
}

export function assertFunnelOwnership(
  existingFunnel: ExistingFunnelRef | null,
  workspaceId: string | null | undefined,
  slug: string,
): void {
  if (existingFunnel && (!workspaceId || existingFunnel.workspace_id !== workspaceId)) {
    throw new Error(`Bu slug boshqa do'konga tegishli: ${slug}`);
  }
}

export interface FunnelSharedFields {
  workspace_id: string;
  product_id: string;
  slug: string;
  status: string;
  price_tiyin: string;
  old_price_tiyin: string | null;
  delivery_fee_tiyin: string;
  payment_settings: Record<string, unknown>;
}

export type FunnelWritePlan =
  | {
      mode: "insert";
      payload: FunnelSharedFields & { content: Record<string, unknown> };
    }
  | {
      mode: "update";
      funnelId: string;
      payload: FunnelSharedFields;
    };

/**
 * Yangi voronka yaratishda default content yoziladi;
 * mavjud voronkada content saqlab qolinadi (faqat narx, yetkazish, to'lov, status, product_id yangilanadi).
 */
export function buildFunnelWritePlan(input: {
  existingFunnel: ExistingFunnelRef | null;
  workspaceId: string;
  productId: string;
  slug: string;
  status: string;
  priceTiyin: string;
  oldPriceTiyin: string | null;
  deliveryFeeTiyin: string;
  paymentSettings: Record<string, unknown>;
  defaultContent: Record<string, unknown>;
}): FunnelWritePlan {
  assertFunnelOwnership(input.existingFunnel, input.workspaceId, input.slug);

  const shared: FunnelSharedFields = {
    workspace_id: input.workspaceId,
    product_id: input.productId,
    slug: input.slug,
    status: input.status,
    price_tiyin: input.priceTiyin,
    old_price_tiyin: input.oldPriceTiyin,
    delivery_fee_tiyin: input.deliveryFeeTiyin,
    payment_settings: input.paymentSettings,
  };

  if (input.existingFunnel) {
    return {
      mode: "update",
      funnelId: input.existingFunnel.id,
      payload: shared,
    };
  }

  return {
    mode: "insert",
    payload: {
      ...shared,
      content: input.defaultContent,
    },
  };
}
