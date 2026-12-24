import "server-only";
import { randomUUID } from "node:crypto";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";

export type SignupStatus = "pending" | "verified" | "completed";

export interface SignupRequest {
  status: SignupStatus;
  shopName: string | null;
  email: string | null;
  expiresAt: string;
}

export type CompleteSignupResult =
  | "ok"
  | "already"
  | "invalid"
  | "phone_taken"
  | "user_taken"
  | "slug_taken";

export type CreateSignupUserResult =
  | { ok: true; userId: string }
  | { ok: false; alreadyExists: boolean };

export interface SignupStore {
  insertRequest(input: {
    browserHash: string;
    telegramHash: string;
    fullName: string;
    shopName: string;
    email: string;
  }): Promise<void>;
  getRequest(browserHash: string): Promise<SignupRequest | null>;
  createUser(email: string, password: string): Promise<CreateSignupUserResult>;
  deleteUser(userId: string): Promise<void>;
  hasMembership(userId: string): Promise<boolean>;
  complete(input: {
    browserHash: string;
    userId: string;
    email: string;
    slug: string;
    connectCode: string;
  }): Promise<CompleteSignupResult>;
}

export function createSupabaseSignupStore(): SignupStore {
  const db = adminDb();
  return {
    async insertRequest(input) {
      const { error } = await db.from("signup_requests").insert({
        browser_token_hash: input.browserHash,
        telegram_token_hash: input.telegramHash,
        full_name: input.fullName,
        shop_name: input.shopName,
        email: input.email,
      });
      if (error) throw new Error(`signup_requests insert: ${error.code}`);
    },
    async getRequest(browserHash) {
      const { data, error } = await db
        .from("signup_requests")
        .select("status, shop_name, email, expires_at")
        .eq("browser_token_hash", browserHash)
        .maybeSingle();
      if (error) throw new Error(`signup_requests select: ${error.code}`);
      if (!data) return null;
      return {
        status: data.status as SignupStatus,
        shopName: data.shop_name ? String(data.shop_name) : null,
        email: data.email ? String(data.email) : null,
        expiresAt: String(data.expires_at),
      };
    },
    async createUser(email, password) {
      const { data, error } = await db.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error || !data.user) {
        const text = `${error?.code ?? ""} ${error?.message ?? ""}`.toLowerCase();
        return { ok: false, alreadyExists: /exists|already|registered/.test(text) };
      }
      return { ok: true, userId: data.user.id };
    },
    async deleteUser(userId) {
      const { error } = await db.auth.admin.deleteUser(userId);
      if (error) throw new Error("auth foydalanuvchini o'chirib bo'lmadi");
    },
    async hasMembership(userId) {
      const { data, error } = await db
        .from("workspace_members")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw new Error(`workspace_members select: ${error.code}`);
      return Boolean(data);
    },
    async complete(input) {
      const { data, error } = await db.rpc("complete_seller_signup", {
        p_browser_hash: input.browserHash,
        p_user_id: input.userId,
        p_email: input.email,
        p_slug: input.slug,
        p_connect_code: input.connectCode,
      });
      if (error) {
        // Slug boshqa so'rov bilan aynan bir paytda band bo'lgan
        if (error.code === "23505" && error.message.includes("slug")) return "slug_taken";
        throw new Error(`complete_seller_signup: ${error.code}`);
      }
      const row = (Array.isArray(data) ? data[0] : data) as { result?: string } | null;
      return (row?.result ?? "invalid") as CompleteSignupResult;
    },
  };
}

// --- E2E: bazasiz, xotirada (production'da isE2EFixturesEnabled doim false) ---

type MemoryRequest = SignupRequest & { telegramHash: string };
const memoryGlobal = globalThis as typeof globalThis & {
  __selleraE2ESignup?: Map<string, MemoryRequest>;
};

function memoryRequests(): Map<string, MemoryRequest> {
  memoryGlobal.__selleraE2ESignup ??= new Map();
  return memoryGlobal.__selleraE2ESignup;
}

export function isSignupFixtureMode(): boolean {
  return (
    isE2EFixturesEnabled() &&
    (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
  );
}

/** Playwright botdagi "Raqamni yuborish" bosilishini shu bilan taqlid qiladi. */
export function verifyE2ESignup(telegramHash: string): boolean {
  for (const req of memoryRequests().values()) {
    if (req.telegramHash === telegramHash && req.status === "pending") {
      req.status = "verified";
      return true;
    }
  }
  return false;
}

function createMemorySignupStore(): SignupStore {
  const requests = memoryRequests();
  return {
    async insertRequest(input) {
      requests.set(input.browserHash, {
        status: "pending",
        shopName: input.shopName,
        email: input.email,
        telegramHash: input.telegramHash,
        expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      });
    },
    async getRequest(browserHash) {
      return requests.get(browserHash) ?? null;
    },
    async createUser() {
      return { ok: true, userId: randomUUID() };
    },
    async deleteUser() {},
    async hasMembership() {
      return false;
    },
    async complete(input) {
      const req = requests.get(input.browserHash);
      if (!req || req.status === "pending") return "invalid";
      req.status = "completed";
      return "ok";
    },
  };
}

export function getSignupStore(): SignupStore {
  return isSignupFixtureMode() ? createMemorySignupStore() : createSupabaseSignupStore();
}
