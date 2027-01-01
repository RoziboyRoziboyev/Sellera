"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminDb } from "@/lib/db/admin";
import { fromSoum } from "@/lib/money";
import { requireSeller } from "./require-seller";

const record = z.object({
  id: z.uuid(),
  number: z.number().int().positive(),
  revision: z.number().int().nonnegative().max(2147483646),
  amount: z.string().trim().regex(/^\d{1,16}$/),
});

export async function recordRefund(input: z.input<typeof record>): Promise<boolean> {
  const session = await requireSeller();
  if (session.role !== "owner") return false;
  const parsed = record.safeParse(input);
  if (!parsed.success) return false;
  const { id, number, revision, amount } = parsed.data;
  const { data, error } = await adminDb().rpc("record_manual_refund", {
    p_workspace: session.workspaceId,
    p_order: id,
    p_actor: session.userId,
    p_revision: revision,
    p_total: fromSoum(amount).toString(),
  });
  if (error || data !== true) return false;
  revalidatePath(`/kabinet/buyurtmalar/${number}`);
  revalidatePath(`/admin/orders/${number}`);
  return true;
}
