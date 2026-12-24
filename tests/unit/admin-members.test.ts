import { describe, expect, it, vi } from "vitest";
import {
  addSellerMember,
  generateTemporaryPassword,
  removeSellerMember,
  resetSellerMemberPassword,
  type SellerMemberAdminRecord,
  type SellerMemberStore,
} from "@/lib/admin/members";

function makeStore(overrides?: Partial<SellerMemberStore>): {
  store: SellerMemberStore;
  audits: unknown[];
} {
  const audits: unknown[] = [];
  const store: SellerMemberStore = {
    workspaceExists: vi.fn(async () => true),
    findMemberByUserId: vi.fn(async () => null),
    findMemberInWorkspace: vi.fn(async () => null),
    insertMember: vi.fn(async () => {}),
    markMustChangePassword: vi.fn(async () => {}),
    deleteMember: vi.fn(async () => {}),
    createAuthUser: vi.fn(async () => ({ ok: true as const, userId: "u-new" })),
    findAuthUserByEmail: vi.fn(async () => null),
    updateAuthUser: vi.fn(async () => {}),
    writeAudit: vi.fn(async (entry) => {
      audits.push(entry);
    }),
    ...overrides,
  };
  return { store, audits };
}

describe("admin seller member management", () => {
  it("generates at least 16-char temporary passwords", () => {
    const pw = generateTemporaryPassword();
    expect(pw.length).toBeGreaterThanOrEqual(16);
  });

  it("rejects ADMIN_EMAILS without making ANY auth.admin or DB write calls", async () => {
    const { store } = makeStore();
    const res = await addSellerMember(store, {
      workspaceId: "ws-1",
      email: "Owner@Sellera.uz",
      actorEmail: "owner@sellera.uz",
      adminEmailsEnv: "owner@sellera.uz",
    });

    expect(res).toEqual({
      ok: false,
      code: "ADMIN_EMAIL_FORBIDDEN",
      error: "Asoschi emailini sotuvchi sifatida qo'shib bo'lmaydi",
    });
    expect(store.createAuthUser).not.toHaveBeenCalled();
    expect(store.findAuthUserByEmail).not.toHaveBeenCalled();
    expect(store.updateAuthUser).not.toHaveBeenCalled();
    expect(store.insertMember).not.toHaveBeenCalled();
  });

  it("creates new member and never writes temporary password to audit log", async () => {
    const { store, audits } = makeStore();
    const res = await addSellerMember(store, {
      workspaceId: "ws-1",
      email: "Seller@Shop.uz",
      actorEmail: "owner@sellera.uz",
      adminEmailsEnv: "owner@sellera.uz",
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.email).toBe("seller@shop.uz");
      expect(res.temporaryPassword.length).toBeGreaterThanOrEqual(16);
      expect(JSON.stringify(audits)).not.toContain(res.temporaryPassword);
    }
    expect(store.insertMember).toHaveBeenCalledWith({
      workspaceId: "ws-1",
      userId: "u-new",
      email: "seller@shop.uz",
      createdByEmail: "owner@sellera.uz",
      role: "owner",
    });
  });

  it("rejects existing auth user who already belongs to another workspace", async () => {
    const otherMember: SellerMemberAdminRecord = {
      userId: "u-existing",
      workspaceId: "ws-other",
      email: "seller@shop.uz",
      role: "owner",
      mustChangePassword: false,
    };
    const { store } = makeStore({
      createAuthUser: vi.fn(async () => ({
        ok: false as const,
        alreadyExists: true,
        error: "User already registered",
      })),
      findAuthUserByEmail: vi.fn(async () => ({ id: "u-existing" })),
      findMemberByUserId: vi.fn(async () => otherMember),
    });

    const res = await addSellerMember(store, {
      workspaceId: "ws-1",
      email: "seller@shop.uz",
      actorEmail: "owner@sellera.uz",
      adminEmailsEnv: "owner@sellera.uz",
    });

    expect(res).toEqual({
      ok: false,
      code: "OTHER_WORKSPACE",
      error: "Bu email boshqa do'konga biriktirilgan",
    });
    expect(store.updateAuthUser).not.toHaveBeenCalled();
    expect(store.insertMember).not.toHaveBeenCalled();
  });

  it("restores unmembered non-admin existing auth user", async () => {
    const { store } = makeStore({
      createAuthUser: vi.fn(async () => ({
        ok: false as const,
        alreadyExists: true,
        error: "User already registered",
      })),
      findAuthUserByEmail: vi.fn(async () => ({ id: "u-existing" })),
      findMemberByUserId: vi.fn(async () => null),
    });

    const res = await addSellerMember(store, {
      workspaceId: "ws-1",
      email: "seller@shop.uz",
      actorEmail: "owner@sellera.uz",
      adminEmailsEnv: "owner@sellera.uz",
    });

    expect(res.ok).toBe(true);
    expect(store.updateAuthUser).toHaveBeenCalledWith("u-existing", {
      password: expect.any(String),
      banDuration: "none",
    });
    expect(store.insertMember).toHaveBeenCalledTimes(1);
  });

  it("resets password and removes member with banDuration 876000h", async () => {
    const member: SellerMemberAdminRecord = {
      userId: "u-1",
      workspaceId: "ws-1",
      email: "seller@shop.uz",
      role: "owner",
      mustChangePassword: false,
    };
    const { store, audits } = makeStore({
      findMemberInWorkspace: vi.fn(async () => member),
    });

    const resetRes = await resetSellerMemberPassword(store, {
      workspaceId: "ws-1",
      userId: "u-1",
      actorEmail: "owner@sellera.uz",
      adminEmailsEnv: "owner@sellera.uz",
    });
    expect(resetRes.ok).toBe(true);
    if (resetRes.ok) {
      expect(JSON.stringify(audits)).not.toContain(resetRes.temporaryPassword);
    }
    expect(store.markMustChangePassword).toHaveBeenCalledWith("ws-1", "u-1");

    const removeRes = await removeSellerMember(store, {
      workspaceId: "ws-1",
      userId: "u-1",
      actorEmail: "owner@sellera.uz",
    });
    expect(removeRes).toEqual({ ok: true, email: "seller@shop.uz" });
    expect(store.deleteMember).toHaveBeenCalledWith("ws-1", "u-1");
    expect(store.updateAuthUser).toHaveBeenCalledWith("u-1", {
      banDuration: "876000h",
    });
  });
});
