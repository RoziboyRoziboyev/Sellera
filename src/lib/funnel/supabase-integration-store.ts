import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  MetaConnectExistingIntegration,
  MetaConnectStore,
  MetaConnectWorkspace,
} from "./meta-connect";
import type {
  AtmosSeedStore,
  FunnelOffersSyncStore,
  MetaCapiSeedStore,
  PilotProductStore,
} from "./seed-helpers";

/**
 * Vault'da sir mavjudligini tekshiradi.
 * Qiymat o'zgaruvchida saqlanmaydi va logga chiqmaydi — faqat null/undefined tekshiruvi.
 */
export async function checkVaultSecretExists(
  db: SupabaseClient,
  secretId: string,
): Promise<boolean> {
  const res = await db.rpc("app_read_secret", { p_id: secretId });
  if (res.error) {
    throw new Error(`Vault tekshiruvida xato: ${res.error.message}`);
  }
  return res.data !== null && res.data !== undefined;
}

async function getExistingIntegration(
  db: SupabaseClient,
  workspaceId: string,
  provider: "atmos" | "meta_capi",
): Promise<{
  id: string;
  config: Record<string, unknown> | null;
  secret_id: string | null;
} | null> {
  const { data, error } = await db
    .from("integrations")
    .select("id, config, secret_id")
    .eq("workspace_id", workspaceId)
    .eq("provider", provider)
    .maybeSingle();
  if (error) throw error;
  return data
    ? {
        id: String(data.id),
        config:
          data.config && typeof data.config === "object"
            ? (data.config as Record<string, unknown>)
            : null,
        secret_id: data.secret_id ? String(data.secret_id) : null,
      }
    : null;
}

export function createSupabaseAtmosStore(db: SupabaseClient): AtmosSeedStore {
  return {
    getExisting: (workspaceId) =>
      getExistingIntegration(db, workspaceId, "atmos"),
    secretExists: (secretId) => checkVaultSecretExists(db, secretId),
    async createSecret(workspaceId, payload) {
      const { data: secretId, error: vaultErr } = await db.rpc(
        "app_create_secret",
        {
          p_secret: JSON.stringify(payload),
          p_name: `atmos:${workspaceId}`,
        },
      );
      if (vaultErr || !secretId) {
        throw new Error(`Atmos Vault xatosi: ${vaultErr?.message ?? "bo'sh"}`);
      }
      return String(secretId);
    },
    async updateSecret(secretId, payload) {
      const { error: vaultErr } = await db.rpc("app_update_secret", {
        p_id: secretId,
        p_secret: JSON.stringify(payload),
      });
      if (vaultErr) {
        throw new Error(`Atmos Vault yangilash xatosi: ${vaultErr.message}`);
      }
    },
    async upsertWithSecret(workspaceId, config, secretId) {
      const { error: intErr } = await db.from("integrations").upsert(
        {
          workspace_id: workspaceId,
          provider: "atmos",
          status: "connected",
          config,
          secret_id: secretId,
        },
        { onConflict: "workspace_id,provider" },
      );
      if (intErr) throw intErr;
    },
  };
}

export function createSupabaseMetaCapiStore(
  db: SupabaseClient,
): MetaCapiSeedStore {
  return {
    getExisting: (workspaceId) =>
      getExistingIntegration(db, workspaceId, "meta_capi"),
    secretExists: (secretId) => checkVaultSecretExists(db, secretId),
    async createSecret(workspaceId, accessToken) {
      const { data: capiSecretId, error: capiVaultErr } = await db.rpc(
        "app_create_secret",
        {
          p_secret: JSON.stringify({ access_token: accessToken }),
          p_name: `meta_capi:${workspaceId}`,
        },
      );
      if (capiVaultErr || !capiSecretId) {
        throw new Error(
          `Meta CAPI Vault xatosi: ${capiVaultErr?.message ?? "bo'sh"}`,
        );
      }
      return String(capiSecretId);
    },
    async updateSecret(secretId, accessToken) {
      const { error: capiVaultErr } = await db.rpc("app_update_secret", {
        p_id: secretId,
        p_secret: JSON.stringify({ access_token: accessToken }),
      });
      if (capiVaultErr) {
        throw new Error(
          `Meta CAPI Vault yangilash xatosi: ${capiVaultErr.message}`,
        );
      }
    },
    async upsertWithSecret(workspaceId, config, secretId) {
      const { error: capiIntErr } = await db.from("integrations").upsert(
        {
          workspace_id: workspaceId,
          provider: "meta_capi",
          status: "connected",
          config,
          secret_id: secretId,
        },
        { onConflict: "workspace_id,provider" },
      );
      if (capiIntErr) throw capiIntErr;
    },
    async updateConfigOnly(workspaceId, config) {
      const { error: capiIntErr } = await db
        .from("integrations")
        .update({ config })
        .eq("workspace_id", workspaceId)
        .eq("provider", "meta_capi");
      if (capiIntErr) throw capiIntErr;
    },
    async insertConfigOnly(workspaceId, config) {
      const { error: capiIntErr } = await db.from("integrations").insert({
        workspace_id: workspaceId,
        provider: "meta_capi",
        status: "connected",
        config,
        secret_id: null,
      });
      if (capiIntErr) throw capiIntErr;
    },
  };
}

/**
 * meta:connect uchun tor doiradagi DB adapteri:
 * faqat workspaces (meta_pixel_id) va integrations (meta_capi) ga murojaat qiladi.
 */
export function createSupabaseMetaConnectStore(
  db: SupabaseClient,
): MetaConnectStore {
  return {
    async getWorkspaceBySlug(slug): Promise<MetaConnectWorkspace | null> {
      const { data, error } = await db
        .from("workspaces")
        .select("id, name, slug, meta_pixel_id")
        .eq("slug", slug)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return {
        id: String(data.id),
        name: String(data.name),
        slug: String(data.slug),
        meta_pixel_id: data.meta_pixel_id ? String(data.meta_pixel_id) : null,
      };
    },
    async getExistingMetaIntegration(
      workspaceId,
    ): Promise<MetaConnectExistingIntegration | null> {
      return getExistingIntegration(db, workspaceId, "meta_capi");
    },
    async updateWorkspacePixel(workspaceId, pixelId) {
      const { error } = await db
        .from("workspaces")
        .update({ meta_pixel_id: pixelId })
        .eq("id", workspaceId);
      if (error) throw error;
    },
    metaCapiStore: createSupabaseMetaCapiStore(db),
  };
}

/**
 * Mahsulotni workspace_id bilan bog'lab yaratish/yangilash adapteri.
 * onboard:seller va M11-B admin paneli tomonidan qayta ishlatiladi.
 */
export function createSupabaseProductStore(db: SupabaseClient): PilotProductStore {
  return {
    async updateProduct(productId, workspaceId, patch) {
      const { data, error } = await db
        .from("products")
        .update(patch)
        .eq("id", productId)
        .eq("workspace_id", workspaceId)
        .select("id")
        .single();
      if (error || !data) {
        throw error ?? new Error("Mahsulot yangilanmadi");
      }
      return { id: String(data.id) };
    },
    async insertProduct(inputRow) {
      const { data, error } = await db
        .from("products")
        .insert(inputRow)
        .select("id")
        .single();
      if (error || !data) {
        throw error ?? new Error("Mahsulot yaratilmadi");
      }
      return { id: String(data.id) };
    },
  };
}

/**
 * Voronka paketlarini (funnel_offers) xavfsiz sinxronizatsiya qilish adapteri.
 * onboard:seller va M11-B admin paneli tomonidan qayta ishlatiladi.
 */
export function createSupabaseOffersStore(
  db: SupabaseClient,
): FunnelOffersSyncStore {
  return {
    async listOffers(workspaceId, funnelId) {
      const { data, error } = await db
        .from("funnel_offers")
        .select("id, title, quantity, price_tiyin, badge, is_default, sort")
        .eq("workspace_id", workspaceId)
        .eq("funnel_id", funnelId);
      if (error) throw error;
      return (data ?? []).map((row) => ({
        id: String(row.id),
        title: String(row.title),
        quantity: Number(row.quantity),
        price_tiyin: String(row.price_tiyin),
        badge: row.badge ? String(row.badge) : null,
        is_default: Boolean(row.is_default),
        sort: Number(row.sort),
      }));
    },
    async countOrdersForOffer(workspaceId, offerId) {
      const { count, error } = await db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("offer_id", offerId);
      if (error) throw error;
      return count ?? 0;
    },
    async countOpenOrdersForOffer(workspaceId, offerId) {
      const { count, error } = await db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", workspaceId)
        .eq("offer_id", offerId)
        .eq("payment_status", "unpaid")
        .neq("stage", "abandoned")
        .neq("fulfillment_status", "cancelled");
      if (error) throw error;
      return count ?? 0;
    },
    async updateOffer(workspaceId, offerId, patch) {
      const { error } = await db
        .from("funnel_offers")
        .update(patch)
        .eq("id", offerId)
        .eq("workspace_id", workspaceId);
      if (error) throw error;
    },
    async insertOffer(workspaceId, funnelId, offer) {
      const { error } = await db.from("funnel_offers").insert({
        ...offer,
        workspace_id: workspaceId,
        funnel_id: funnelId,
      });
      if (error) throw error;
    },
    async deleteOffer(workspaceId, offerId) {
      const { error } = await db
        .from("funnel_offers")
        .delete()
        .eq("id", offerId)
        .eq("workspace_id", workspaceId);
      if (error) throw error;
    },
  };
}
