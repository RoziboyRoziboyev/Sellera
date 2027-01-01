import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ session: vi.fn(), rpc: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/seller/require-seller", () => ({ requireSeller: mocks.session }));
vi.mock("@/lib/db/admin", () => ({ adminDb: () => ({ rpc: mocks.rpc }) }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.refresh }));
import { recordRefund } from "@/lib/seller/refund-action";

const input = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", number: 1004, revision: 2, amount: "149000" };
describe("manual refund record", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.session.mockResolvedValue({ role: "owner", workspaceId: "ws", userId: "u" });
    mocks.rpc.mockResolvedValue({ data: true, error: null });
  });
  it("scopes the write to the session and uses exact tiyin", async () => {
    const withExtraFields = { ...input, workspaceId: "other", userId: "other" };
    expect(await recordRefund(withExtraFields)).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("record_manual_refund", {
      p_workspace: "ws", p_actor: "u", p_order: input.id, p_revision: 2, p_total: "14900000",
    });
    expect(mocks.refresh).toHaveBeenCalledWith("/kabinet/buyurtmalar/1004");
  });
  it("rejects other roles and invalid values", async () => {
    for (const amount of ["-1", "0.5", "1e10", ""]) {
      expect(await recordRefund({ ...input, amount })).toBe(false);
    }
    for (const role of ["operator", "viewer", "marketer", "admin"]) {
      mocks.session.mockResolvedValue({ role });
      expect(await recordRefund(input)).toBe(false);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("rejects a stale version and never displays database messages", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: false }).mockResolvedValueOnce({ error: new Error("DB") });
    expect(await recordRefund(input)).toBe(false);
    expect(await recordRefund(input)).toBe(false);
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});
