import "server-only";
import { adminDb } from "@/lib/db/admin";
import { isSignupFixtureMode } from "@/lib/signup/store";

export type ConsumeResetResult =
  | { result: "ok"; userId: string }
  | { result: "expired" | "locked" | "wrong" };

export interface ResetStore {
  create(input: { browserHash: string; telegramHash: string; email: string }): Promise<void>;
  consume(browserHash: string, code: string): Promise<ConsumeResetResult>;
  /** Yangi parol yoziladi va kirish emaili qaytadi. */
  setPassword(userId: string, password: string): Promise<{ email: string } | null>;
}

function createSupabaseResetStore(): ResetStore {
  const db = adminDb();
  return {
    async create(input) {
      const { error } = await db.rpc("create_password_reset", {
        p_browser_hash: input.browserHash,
        p_telegram_hash: input.telegramHash,
        p_email: input.email,
      });
      if (error) throw new Error(`create_password_reset: ${error.code}`);
    },
    async consume(browserHash, code) {
      const { data, error } = await db.rpc("consume_password_reset", {
        p_browser_hash: browserHash,
        p_code: code,
      });
      if (error) throw new Error(`consume_password_reset: ${error.code}`);
      const row = (Array.isArray(data) ? data[0] : data) as {
        result?: string;
        user_id?: string | null;
      } | null;
      if (row?.result === "ok" && row.user_id) return { result: "ok", userId: row.user_id };
      return {
        result: row?.result === "wrong" || row?.result === "locked" ? row.result : "expired",
      };
    },
    async setPassword(userId, password) {
      const { data, error } = await db.auth.admin.updateUserById(userId, { password });
      if (error || !data.user?.email) return null;
      const { error: memberErr } = await db
        .from("workspace_members")
        .update({ must_change_password: false })
        .eq("user_id", userId);
      if (memberErr) throw new Error(`workspace_members: ${memberErr.code}`);
      return { email: data.user.email };
    },
  };
}

/** E2E: bazasiz, faqat "123456" kodi to'g'ri (production'da isSignupFixtureMode doim false). */
const fixtureStore: ResetStore = {
  async create() {},
  async consume(_browserHash, code) {
    return code === "123456" ? { result: "ok", userId: "e2e" } : { result: "wrong" };
  },
  async setPassword() {
    return { email: "e2e-seller@sellera.test" };
  },
};

export function getResetStore(): ResetStore {
  return isSignupFixtureMode() ? fixtureStore : createSupabaseResetStore();
}
