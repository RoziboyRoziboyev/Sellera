import { adminDb } from "@/lib/db/admin";
import { runOrderOutboxFastPath } from "@/lib/outbox/worker";
import {
  createAtmosProvider,
  loadAtmosProviderContext,
} from "@/lib/payments/atmos";
import type { PaymentProvider, ProviderCtx } from "@/lib/payments/types";

const TEN_MINUTES_MS = 10 * 60 * 1000;
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export interface PendingPaymentRow {
  id: string;
  workspace_id: string;
  order_id: string;
  amount_tiyin: string | number;
  provider_txn_id: string | null;
  created_at: string;
}

export interface PaymentPollStore {
  listStalePending(olderThanIso: string, limit: number): Promise<PendingPaymentRow[]>;
  getProviderContext(workspaceId: string): Promise<ProviderCtx | null>;
  applyPaid(
    workspaceId: string,
    paymentId: string,
    providerTxnId: string,
    amountTiyin: string,
  ): Promise<{ changed: boolean; orderId: string | null }>;
  markFailed(
    workspaceId: string,
    paymentId: string,
    reason: string,
    nextState: "failed" | "cancelled",
  ): Promise<void>;
  triggerOutboxFastPath(orderId: string): Promise<void>;
}

export interface PaymentPollStats {
  checked: number;
  paid: number;
  failed: number;
  expired: number;
}

export function createSupabasePaymentPollStore(): PaymentPollStore {
  const db = adminDb();
  const ctxCache = new Map<string, ProviderCtx | null>();

  return {
    async listStalePending(olderThanIso, limit) {
      const { data, error } = await db
        .from("payments")
        .select("id, workspace_id, order_id, amount_tiyin, provider_txn_id, created_at")
        .eq("provider", "atmos")
        .eq("state", "pending")
        .lt("created_at", olderThanIso)
        .order("created_at", { ascending: true })
        .limit(limit);

      if (error) {
        throw new Error(`payment-poll list xatosi: ${error.message}`);
      }
      return (data ?? []) as PendingPaymentRow[];
    },

    async getProviderContext(workspaceId) {
      if (ctxCache.has(workspaceId)) {
        return ctxCache.get(workspaceId) ?? null;
      }
      const ctx = await loadAtmosProviderContext(workspaceId);
      ctxCache.set(workspaceId, ctx);
      return ctx;
    },

    async applyPaid(workspaceId, paymentId, providerTxnId, amountTiyin) {
      const { data, error } = await db.rpc("apply_payment_callback", {
        p_workspace_id: workspaceId,
        p_payment_id: paymentId,
        p_provider_txn_id: providerTxnId,
        p_amount_tiyin: amountTiyin,
      });
      if (error) {
        throw new Error(`apply_payment_callback xatosi: ${error.message}`);
      }
      const row = (Array.isArray(data) ? data[0] : data) as {
        changed?: boolean;
        order_id?: string | null;
      } | null;
      return {
        changed: Boolean(row?.changed),
        orderId: row?.order_id ?? null,
      };
    },

    async markFailed(workspaceId, paymentId, reason, nextState) {
      const { error } = await db.rpc("mark_payment_failed", {
        p_workspace_id: workspaceId,
        p_payment_id: paymentId,
        p_reason: reason,
        p_next_state: nextState,
      });
      if (error) {
        throw new Error(`mark_payment_failed xatosi: ${error.message}`);
      }
    },

    async triggerOutboxFastPath(orderId) {
      await runOrderOutboxFastPath(orderId);
    },
  };
}

export async function runPaymentPoll(options?: {
  store?: PaymentPollStore;
  provider?: PaymentProvider;
  now?: () => number;
  limit?: number;
}): Promise<PaymentPollStats> {
  const now = options?.now ?? Date.now;
  const nowMs = now();
  const store = options?.store ?? createSupabasePaymentPollStore();
  const provider = options?.provider ?? createAtmosProvider();
  const limit = options?.limit ?? 50;

  const olderThanIso = new Date(nowMs - TEN_MINUTES_MS).toISOString();
  const pending = await store.listStalePending(olderThanIso, limit);

  let checked = 0;
  let paid = 0;
  let failed = 0;
  let expired = 0;

  for (const row of pending) {
    checked += 1;
    const createdMs = Date.parse(row.created_at);
    const isExpired =
      Number.isFinite(createdMs) && nowMs - createdMs >= TWENTY_FOUR_HOURS_MS;

    const ctx = await store.getProviderContext(row.workspace_id);
    if (ctx && row.provider_txn_id) {
      const status = await provider.getStatus(ctx, row.provider_txn_id);
      if (status === "paid") {
        const res = await store.applyPaid(
          row.workspace_id,
          row.id,
          row.provider_txn_id,
          String(row.amount_tiyin),
        );
        if (res.changed && res.orderId) {
          await store.triggerOutboxFastPath(res.orderId);
        }
        paid += 1;
        continue;
      }
      if (status === "cancelled" || status === "failed") {
        await store.markFailed(row.workspace_id, row.id, status, status);
        failed += 1;
        continue;
      }
    }

    if (isExpired) {
      await store.markFailed(row.workspace_id, row.id, "expired", "failed");
      expired += 1;
    }
  }

  return { checked, paid, failed, expired };
}
