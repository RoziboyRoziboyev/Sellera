import { randomBytes } from "node:crypto";
import { z } from "zod";
import { isAllowedAdminEmail } from "./auth";

const memberEmailSchema = z.string().trim().email().max(254);

export function generateTemporaryPassword(): string {
  // 12 bayt -> 16 ta base64url belgi (kamida 16 belgi)
  return randomBytes(12).toString("base64url");
}

export type MemberRole = "owner" | "operator";

export interface SellerMemberAdminRecord {
  userId: string;
  workspaceId: string;
  email: string;
  role: string;
  mustChangePassword: boolean;
}

export interface SellerMemberStore {
  workspaceExists(workspaceId: string): Promise<boolean>;
  findMemberByUserId(userId: string): Promise<SellerMemberAdminRecord | null>;
  findMemberInWorkspace(
    workspaceId: string,
    userId: string,
  ): Promise<SellerMemberAdminRecord | null>;
  insertMember(record: {
    workspaceId: string;
    userId: string;
    email: string;
    createdByEmail: string;
    role: MemberRole;
  }): Promise<void>;
  markMustChangePassword(workspaceId: string, userId: string): Promise<void>;
  deleteMember(workspaceId: string, userId: string): Promise<void>;
  createAuthUser(input: {
    email: string;
    password: string;
  }): Promise<
    | { ok: true; userId: string }
    | { ok: false; alreadyExists: boolean; error: string }
  >;
  findAuthUserByEmail(email: string): Promise<{ id: string } | null>;
  updateAuthUser(
    userId: string,
    input: { password?: string; banDuration?: "none" | "876000h" },
  ): Promise<void>;
  writeAudit(input: {
    actorEmail: string;
    workspaceId: string;
    action: string;
    entityId: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
  }): Promise<void>;
}

export type AddSellerMemberResult =
  | { ok: true; userId: string; email: string; temporaryPassword: string }
  | { ok: false; code: string; error: string };

export async function addSellerMember(
  store: SellerMemberStore,
  input: {
    workspaceId: string;
    email: string;
    actorEmail: string;
    adminEmailsEnv?: string;
    role?: MemberRole;
  },
): Promise<AddSellerMemberResult> {
  const role = input.role ?? "owner";
  const parsed = memberEmailSchema.safeParse(input.email);
  if (!parsed.success) {
    return {
      ok: false,
      code: "VALIDATION",
      error: "To'g'ri email manzilini kiriting",
    };
  }
  const email = parsed.data.toLowerCase();

  // Qat'iy himoya: ADMIN_EMAILS dagi email bilan hech qanday auth.admin chaqiruvi bajarilmasin
  if (isAllowedAdminEmail(email, input.adminEmailsEnv)) {
    return {
      ok: false,
      code: "ADMIN_EMAIL_FORBIDDEN",
      error: "Asoschi emailini sotuvchi sifatida qo'shib bo'lmaydi",
    };
  }

  const wsExists = await store.workspaceExists(input.workspaceId);
  if (!wsExists) {
    return { ok: false, code: "NOT_FOUND", error: "Do'kon topilmadi" };
  }

  const temporaryPassword = generateTemporaryPassword();
  const created = await store.createAuthUser({
    email,
    password: temporaryPassword,
  });

  let userId: string;
  if (created.ok) {
    userId = created.userId;
  } else if (created.alreadyExists) {
    const existingAuth = await store.findAuthUserByEmail(email);
    if (!existingAuth) {
      return {
        ok: false,
        code: "AUTH_ERROR",
        error: "Foydalanuvchini topib bo'lmadi",
      };
    }

    const existingMember = await store.findMemberByUserId(existingAuth.id);
    if (existingMember) {
      if (existingMember.workspaceId === input.workspaceId) {
        return {
          ok: false,
          code: "ALREADY_MEMBER",
          error: "Bu foydalanuvchi allaqachon ushbu do'konga biriktirilgan",
        };
      }
      return {
        ok: false,
        code: "OTHER_WORKSPACE",
        error: "Bu email boshqa do'konga biriktirilgan",
      };
    }

    // A'zoliksiz va admin bo'lmagan mavjud auth foydalanuvchini tiklash
    await store.updateAuthUser(existingAuth.id, {
      password: temporaryPassword,
      banDuration: "none",
    });
    userId = existingAuth.id;
  } else {
    return {
      ok: false,
      code: "AUTH_ERROR",
      error: created.error,
    };
  }

  await store.insertMember({
    workspaceId: input.workspaceId,
    userId,
    email,
    createdByEmail: input.actorEmail,
    role,
  });

  await store.writeAudit({
    actorEmail: input.actorEmail,
    workspaceId: input.workspaceId,
    action: "sellerMemberAdded",
    entityId: userId,
    after: { email, role },
  });

  return { ok: true, userId, email, temporaryPassword };
}

export async function resetSellerMemberPassword(
  store: SellerMemberStore,
  input: {
    workspaceId: string;
    userId: string;
    actorEmail: string;
    adminEmailsEnv?: string;
  },
): Promise<AddSellerMemberResult> {
  const member = await store.findMemberInWorkspace(
    input.workspaceId,
    input.userId,
  );
  if (!member) {
    return { ok: false, code: "NOT_FOUND", error: "A'zo topilmadi" };
  }

  if (isAllowedAdminEmail(member.email, input.adminEmailsEnv)) {
    return {
      ok: false,
      code: "ADMIN_EMAIL_FORBIDDEN",
      error: "Asoschi emailiga ruxsat yo'q",
    };
  }

  const temporaryPassword = generateTemporaryPassword();
  await store.updateAuthUser(member.userId, {
    password: temporaryPassword,
    banDuration: "none",
  });
  await store.markMustChangePassword(input.workspaceId, member.userId);

  await store.writeAudit({
    actorEmail: input.actorEmail,
    workspaceId: input.workspaceId,
    action: "sellerMemberPasswordReset",
    entityId: member.userId,
    after: { email: member.email },
  });

  return {
    ok: true,
    userId: member.userId,
    email: member.email,
    temporaryPassword,
  };
}

export async function removeSellerMember(
  store: SellerMemberStore,
  input: {
    workspaceId: string;
    userId: string;
    actorEmail: string;
  },
): Promise<{ ok: true; email: string } | { ok: false; code: string; error: string }> {
  const member = await store.findMemberInWorkspace(
    input.workspaceId,
    input.userId,
  );
  if (!member) {
    return { ok: false, code: "NOT_FOUND", error: "A'zo topilmadi" };
  }

  await store.deleteMember(input.workspaceId, member.userId);
  await store.updateAuthUser(member.userId, { banDuration: "876000h" });

  await store.writeAudit({
    actorEmail: input.actorEmail,
    workspaceId: input.workspaceId,
    action: "sellerMemberRemoved",
    entityId: member.userId,
    before: { email: member.email },
  });

  return { ok: true, email: member.email };
}
