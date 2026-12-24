import "server-only";
import { adminDb } from "@/lib/db/admin";
import { writeAdminAuditLog } from "./audit";
import type { SellerMemberAdminRecord, SellerMemberStore } from "./members";

export function createSupabaseSellerMemberStore(): SellerMemberStore {
  const db = adminDb();

  return {
    async workspaceExists(workspaceId: string): Promise<boolean> {
      const { data } = await db
        .from("workspaces")
        .select("id")
        .eq("id", workspaceId)
        .maybeSingle();
      return Boolean(data);
    },

    async findMemberByUserId(
      userId: string,
    ): Promise<SellerMemberAdminRecord | null> {
      const { data, error } = await db
        .from("workspace_members")
        .select("user_id, workspace_id, email, role, must_change_password")
        .eq("user_id", userId)
        .maybeSingle();
      // Xato "topilmadi" deb o'qilsa, mavjud a'zoning paroli almashib qolishi mumkin
      if (error) throw new Error(`A'zoni o'qishda xato: ${error.message}`);
      if (!data) return null;
      return {
        userId: String(data.user_id),
        workspaceId: String(data.workspace_id),
        email: String(data.email ?? ""),
        role: String(data.role),
        mustChangePassword: Boolean(data.must_change_password),
      };
    },

    async findMemberInWorkspace(
      workspaceId: string,
      userId: string,
    ): Promise<SellerMemberAdminRecord | null> {
      const { data, error } = await db
        .from("workspace_members")
        .select("user_id, workspace_id, email, role, must_change_password")
        .eq("workspace_id", workspaceId)
        .eq("user_id", userId)
        .maybeSingle();
      // Xato "topilmadi" deb o'qilsa, mavjud a'zoning paroli almashib qolishi mumkin
      if (error) throw new Error(`A'zoni o'qishda xato: ${error.message}`);
      if (!data) return null;
      return {
        userId: String(data.user_id),
        workspaceId: String(data.workspace_id),
        email: String(data.email ?? ""),
        role: String(data.role),
        mustChangePassword: Boolean(data.must_change_password),
      };
    },

    async insertMember(record) {
      const { error } = await db.from("workspace_members").insert({
        workspace_id: record.workspaceId,
        user_id: record.userId,
        role: record.role,
        email: record.email,
        must_change_password: true,
        created_by_email: record.createdByEmail,
      });
      if (error) {
        throw new Error(`A'zo qo'shishda xato: ${error.message}`);
      }
    },

    async markMustChangePassword(workspaceId: string, userId: string) {
      const { error } = await db
        .from("workspace_members")
        .update({ must_change_password: true })
        .eq("workspace_id", workspaceId)
        .eq("user_id", userId);
      if (error) {
        throw new Error(`A'zoni yangilashda xato: ${error.message}`);
      }
    },

    async deleteMember(workspaceId: string, userId: string) {
      const { error } = await db
        .from("workspace_members")
        .delete()
        .eq("workspace_id", workspaceId)
        .eq("user_id", userId);
      if (error) {
        throw new Error(`A'zoni o'chirishda xato: ${error.message}`);
      }
    },

    async createAuthUser(input) {
      const { data, error } = await db.auth.admin.createUser({
        email: input.email,
        password: input.password,
        email_confirm: true,
      });
      if (error) {
        const msg = error.message.toLowerCase();
        const alreadyExists =
          msg.includes("already") ||
          msg.includes("registered") ||
          msg.includes("exists");
        return { ok: false, alreadyExists, error: error.message };
      }
      if (!data.user) {
        return {
          ok: false,
          alreadyExists: false,
          error: "Auth foydalanuvchi yaratilmadi",
        };
      }
      return { ok: true, userId: data.user.id };
    },

    async findAuthUserByEmail(email: string): Promise<{ id: string } | null> {
      const target = email.trim().toLowerCase();
      for (let page = 1; page <= 10; page += 1) {
        const { data, error } = await db.auth.admin.listUsers({
          page,
          perPage: 200,
        });
        if (error || !data.users || data.users.length === 0) break;
        const found = data.users.find(
          (u) => (u.email ?? "").trim().toLowerCase() === target,
        );
        if (found) return { id: found.id };
        if (data.users.length < 200) break;
      }
      return null;
    },

    async updateAuthUser(userId, input) {
      const { error } = await db.auth.admin.updateUserById(userId, {
        ...(input.password !== undefined ? { password: input.password } : {}),
        ...(input.banDuration !== undefined
          ? { ban_duration: input.banDuration }
          : {}),
        email_confirm: true,
      });
      if (error) {
        throw new Error(`Auth foydalanuvchini yangilashda xato: ${error.message}`);
      }
    },

    async writeAudit(input) {
      await writeAdminAuditLog(db, {
        actorEmail: input.actorEmail,
        action: input.action,
        entityType: "workspace",
        entityId: input.workspaceId,
        workspaceId: input.workspaceId,
        before: input.before ?? null,
        after: input.after ?? null,
      });
    },
  };
}
