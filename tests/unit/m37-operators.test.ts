import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { UNLIMITED_ACCESS } from "@/lib/access";
import type { SellerMemberStore } from "@/lib/admin/members";
import type { SellerRole, SellerSession } from "@/lib/seller/auth";
import { addOperator, removeOperator, resetOperatorPassword } from "@/lib/seller/operators";
import { requireSeller } from "@/lib/seller/require-seller";
import { handleSellerUpload } from "@/lib/seller/upload";

const session = (role: SellerRole, mustChangePassword = false): SellerSession => ({
  userId: "u1",
  email: "op@shop.uz",
  workspaceId: "ws-1",
  workspaceName: "Do'kon",
  workspaceSlug: "shop",
  role,
  mustChangePassword,
  telegramConnected: false,
  telegramChatLast4: null,
  access: { ...UNLIMITED_ACCESS, plan: "start" },
});

function visit(role: SellerRole, options: { allowOperator?: boolean; mustChange?: boolean } = {}) {
  return requireSeller({
    allowOperator: options.allowOperator,
    deps: {
      getUser: async () => ({ id: "u1", email: "op@shop.uz" }),
      getMembership: async () => session(role, options.mustChange),
      signOut: async () => {},
    },
    redirectFn: (path) => {
      throw new Error(`redirect:${path}`);
    },
  });
}

function makeStore(memberRole = "operator") {
  const store = {
    workspaceExists: vi.fn(async () => true),
    findMemberByUserId: vi.fn(async () => null),
    findMemberInWorkspace: vi.fn(async (workspaceId: string, userId: string) =>
      workspaceId === "ws-1" && userId === "op-1"
        ? { userId, workspaceId, email: "op@shop.uz", role: memberRole, mustChangePassword: false }
        : null,
    ),
    insertMember: vi.fn(async () => {}),
    markMustChangePassword: vi.fn(async () => {}),
    deleteMember: vi.fn(async () => {}),
    createAuthUser: vi.fn(async () => ({ ok: true as const, userId: "op-1" })),
    findAuthUserByEmail: vi.fn(async () => null),
    updateAuthUser: vi.fn(async () => {}),
    writeAudit: vi.fn(async () => {}),
  };
  return store satisfies SellerMemberStore;
}

function makeDb(operatorCount: number, max: number) {
  const chain = (result: unknown) => {
    const c: Record<string, unknown> = {
      select: () => c,
      eq: () => c,
      order: async () => result,
      maybeSingle: async () => result,
    };
    return c;
  };
  return {
    from: (table: string) =>
      table === "plan_limits"
        ? chain({ data: { max_operators: max }, error: null })
        : chain({
            data: Array.from({ length: operatorCount }, (_, i) => ({ user_id: `o${i}`, email: `o${i}@x.uz` })),
            error: null,
          }),
  } as never;
}

const owner = session("owner");
const allow = async () => true;

describe("M37 — operator akkauntlari", () => {
  it("sends an operator to orders everywhere except explicitly allowed places", async () => {
    await expect(visit("operator")).rejects.toThrow("redirect:/kabinet/buyurtmalar");
    await expect(visit("operator", { allowOperator: true })).resolves.toMatchObject({ role: "operator" });
    await expect(visit("operator", { allowOperator: true, mustChange: true })).rejects.toThrow("redirect:/kabinet/parol");
    await expect(visit("owner")).resolves.toMatchObject({ role: "owner" });
  });

  it("opens only orders, password and order actions to operators", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => [f, readFileSync(join("src", f), "utf8")] as const);
    const found = files
      .map(([f, text]) => [f, text.match(/allowOperator: true/g)?.length ?? 0] as const)
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => a.localeCompare(b));
    expect(Object.fromEntries(found)).toEqual({
      "app/kabinet/buyurtmalar/[number]/page.tsx": 1,
      "app/kabinet/buyurtmalar/page.tsx": 1,
      "app/kabinet/parol/page.tsx": 1,
      // parol, manzil, holat, pochta, izoh
      "lib/seller/actions.ts": 5,
    });
  });

  it("refuses image upload from an operator", async () => {
    const res = await handleSellerUpload(
      new Request("https://sellera.uz/api/kabinet/upload", { method: "POST", headers: { origin: "https://sellera.uz" } }),
      { siteUrlEnv: "https://sellera.uz", getSession: async () => session("operator") },
    );
    expect(res.status).toBe(401);
  });

  it("creates an operator with a temporary password and the operator role", async () => {
    const store = makeStore();
    const res = await addOperator(makeDb(0, 1), store, owner, "Op@Shop.uz", allow);
    expect(res).toMatchObject({ ok: true, email: "op@shop.uz" });
    expect(store.insertMember).toHaveBeenCalledWith(expect.objectContaining({ role: "operator", workspaceId: "ws-1" }));
    expect(JSON.stringify(store.writeAudit.mock.calls)).not.toContain(res.ok ? res.temporaryPassword : "x");
  });

  it("stops at the plan limit before opening an account, and maps the database guard", async () => {
    const full = makeStore();
    expect(await addOperator(makeDb(1, 1), full, owner, "op@shop.uz", allow)).toMatchObject({
      ok: false,
      error: expect.stringContaining("soni tugadi"),
    });
    expect(full.createAuthUser).not.toHaveBeenCalled();

    const race = makeStore();
    race.insertMember.mockRejectedValue(new Error("A'zo qo'shishda xato: PLAN_LIMIT_OPERATORS"));
    expect(await addOperator(makeDb(0, 1), race, owner, "op@shop.uz", allow)).toMatchObject({
      error: expect.stringContaining("soni tugadi"),
    });
  });

  it("never lets the owner reset or remove another owner or someone from another shop", async () => {
    for (const [store, userId] of [[makeStore("owner"), "op-1"], [makeStore(), "begona"]] as const) {
      expect(await resetOperatorPassword(store, owner, userId)).toMatchObject({ ok: false });
      expect(await removeOperator(store, owner, userId)).toMatchObject({ ok: false });
      expect(store.updateAuthUser).not.toHaveBeenCalled();
      expect(store.deleteMember).not.toHaveBeenCalled();
    }
    const store = makeStore();
    expect(await removeOperator(store, owner, "op-1")).toEqual({ ok: true });
    expect(store.deleteMember).toHaveBeenCalledWith("ws-1", "op-1");
    expect(store.updateAuthUser).toHaveBeenCalledWith("op-1", { banDuration: "876000h" });
  });
});
