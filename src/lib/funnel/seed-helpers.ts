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
