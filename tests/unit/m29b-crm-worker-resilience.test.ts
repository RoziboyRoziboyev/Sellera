import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { CrmHandlerStore } from "@/lib/outbox/handlers/crm";
import type { OutboxRow } from "@/lib/outbox/handlers/telegram";
import { runOutboxWorker, type OutboxWorkerStore } from "@/lib/outbox/worker";

vi.mock("@/lib/sentry/capture", () => ({ captureServerException: vi.fn() }));

function row(id: number, workspaceId: string): OutboxRow {
  return {
    id,
    workspace_id: workspaceId,
    topic: "crm.update",
    order_id: null,
    payload: { kind: "test" },
    dedupe_key: `crm:${id}`,
    status: "processing",
    attempts: 0,
    next_attempt_at: "2026-12-22T10:00:00Z",
    locked_until: null,
    last_error: null,
    created_at: "2026-12-22T10:00:00Z",
  };
}

function workerStore(rows: OutboxRow[], log: unknown[][]): OutboxWorkerStore {
  return {
    claim: async (topics: string[]) => (topics.includes("crm.update") ? rows : []),
    complete: async (id: number) => {
      log.push(["done", id]);
    },
    fail: async (id: number, error: string) => {
      log.push(["fail", id, error]);
      return { status: "pending" };
    },
  } as unknown as OutboxWorkerStore;
}

describe("M29 PR-B: CRM worker barqarorligi", () => {
  it("timeout'da integratsiya 'error' bo'ladi (kabinetda ko'rinadi)", async () => {
    const marks: unknown[][] = [];
    const log: unknown[][] = [];
    const store: CrmHandlerStore = {
      getCrmIntegration: async () => ({
        status: "connected",
        url: "https://crm.example.com/hook",
        connectedAt: "2026-12-22T09:00:00Z",
        secret: "s",
        lastError: null,
      }),
      getCrmOrderBundle: async () => null,
      markCrmIntegrationState: async (...args) => {
        marks.push(args);
      },
    };
    await runOutboxWorker({
      store: workerStore([row(1, "ws-a")], log),
      crmDeps: {
        store,
        lookupImpl: async () => {
          throw new Error("CRM DNS vaqti tugadi");
        },
      },
    });
    expect(marks).toEqual([["ws-a", "error", "timeout"]]);
    expect(log).toEqual([["fail", 1, "timeout"]]);
  });

  it("bitta do'kondagi ichki xato boshqa do'kon qatorini to'xtatmaydi va xato matni saqlanmaydi", async () => {
    const log: unknown[][] = [];
    const store: CrmHandlerStore = {
      getCrmIntegration: async (ws) => {
        if (ws === "ws-bad") throw new Error("Vault: sir o'qilmadi (maxfiy)");
        return null;
      },
      getCrmOrderBundle: async () => null,
      markCrmIntegrationState: async () => {},
    };
    await runOutboxWorker({
      store: workerStore([row(1, "ws-bad"), row(2, "ws-good")], log),
      crmDeps: { store },
    });
    expect(log).toEqual([
      ["fail", 1, "internal_error"],
      ["done", 2],
    ]);
  });

  it("oxirgi muvaffaqiyat outbox_complete yozgan 'HTTP 2xx' izohi bilan topiladi", () => {
    const src = readFileSync("src/lib/seller/queries.ts", "utf8");
    expect(src).toContain('.like("last_error", "HTTP 2%")');
  });
});
