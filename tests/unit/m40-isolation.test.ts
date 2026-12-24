import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleSellerLogin } from "@/lib/seller/handlers";
import { loadSellerMembershipByUserId } from "@/lib/seller/require-seller";

const memberResult = vi.hoisted(() => ({
  value: { data: null, error: null } as { data: unknown; error: { message: string } | null },
}));

vi.mock("@/lib/db/admin", () => ({
  adminDb: () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => memberResult.value,
    };
    return { from: () => chain };
  },
}));

afterEach(() => vi.restoreAllMocks());

/** Do'konga bog'liq bo'lmagan jadvallar: umumiy ma'lumotnoma. */
const SHARED_TABLES = new Set(["plan_limits", "pochta_districts"]);

describe("do'konlar ajralishi", () => {
  it("kabinet so'rovlarining har biri workspace_id bilan cheklangan", () => {
    const missing: string[] = [];
    for (const dir of ["src/lib/seller", "src/lib/agent", "src/lib/leads", "src/lib/integrations"]) {
      for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
        const source = readFileSync(join(dir, file), "utf8");
        for (const match of source.matchAll(/\.from\("(\w+)"\)/g)) {
          const table = match[1];
          if (SHARED_TABLES.has(table)) continue;
          const rest = source.slice(match.index + match[0].length, match.index + 1000);
          const statement = rest.split(/;|\n\s*\]\)|\.from\(/)[0];
          const scoped =
            /workspace_id|workspaceId/.test(statement) ||
            (table === "workspaces" && statement.includes('"id"'));
          if (!scoped) {
            const line = source.slice(0, match.index).split("\n").length;
            missing.push(`${dir}/${file}:${line} ${table}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

describe("baza uzilishi sotuvchini chiqarib yubormaydi", () => {
  it("a'zolik o'qilmasa xato beradi, a'zo yo'q bo'lsa null", async () => {
    memberResult.value = { data: null, error: { message: "timeout" } };
    await expect(loadSellerMembershipByUserId("u-1")).rejects.toThrow("workspace_members");
    memberResult.value = { data: null, error: null };
    await expect(loadSellerMembershipByUserId("u-1")).resolves.toBeNull();
  });

  it("login: baza javob bermasa 503, sessiya yopilmaydi", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const signOut = vi.fn(async () => {});
    const res = await handleSellerLogin(
      new Request("https://sellera.uz/api/kabinet/login", {
        method: "POST",
        headers: { origin: "https://sellera.uz", "content-type": "application/json" },
        body: JSON.stringify({ email: "a@b.uz", password: "x" }),
      }),
      {
        siteUrlEnv: "https://sellera.uz",
        hasAuthEnv: () => true,
        hitRateLimit: async () => true,
        getMembership: async () => {
          throw new Error("timeout");
        },
        createAuth: () => ({
          signInWithPassword: async () => ({ user: { id: "u-1" }, error: false }),
          signOut,
        }),
      },
    );
    expect(res.status).toBe(503);
    expect(signOut).not.toHaveBeenCalled();
  });
});
