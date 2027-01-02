import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry/capture", () => ({ captureServerException: vi.fn() }));

import type { OutboxRow } from "@/lib/outbox/handlers/telegram";
import { runOutboxWorker, type OutboxWorkerStore } from "@/lib/outbox/worker";

const row = (id: number, workspace: string): OutboxRow =>
  ({
    id, workspace_id: workspace, topic: "telegram.send", order_id: null, payload: { kind: "test" }, dedupe_key: `k${id}`,
    status: "processing", attempts: 0, next_attempt_at: "", locked_until: null, last_error: null, created_at: "2027-01-02T00:00:00Z",
  }) as OutboxRow;

function makeStore(queue: OutboxRow[], listDueInRounds?: OutboxWorkerStore["listDueInRounds"]) {
  const left = new Map(queue.map((item) => [item.id, item]));
  const claim = vi.fn(async (_topics: string[], limit: number, _lock: number, ids?: number[] | null) => {
    const picked = [...left.values()].filter((item) => !ids || ids.includes(item.id)).slice(0, limit);
    picked.forEach((item) => left.delete(item.id));
    return picked;
  });
  const done: number[] = [];
  const store = {
    claim,
    complete: async (id: number) => void done.push(id),
    fail: async () => ({ status: "pending" }),
    findPendingIdsForOrder: async () => [],
    getWorkspaceChatId: async () => -1,
    getOrderBundle: async () => null,
    lockCardSend: async () => async () => undefined,
    setTelegramMessageId: async () => {},
    ...(listDueInRounds ? { listDueInRounds } : {}),
  } as unknown as OutboxWorkerStore;
  queues.set(store, left);
  return { store, done, claim };
}
const queues = new WeakMap<object, Map<number, OutboxRow>>();
const addToQueue = (store: OutboxWorkerStore, item: OutboxRow) => queues.get(store)!.set(item.id, item);

const telegram = { sendMessage: async () => ({ messageId: 1 }), editMessageText: vi.fn(), answerCallbackQuery: vi.fn() };
const run = (store: OutboxWorkerStore) =>
  runOutboxWorker({ store, telegram, batchSize: 3, runCrm: false, runPochta: false, runAgent: false });

describe("M65: Telegram/Meta navbati do'konlar orasida teng", () => {
  const queue = [...Array.from({ length: 7 }, (_, i) => row(i + 1, "A")), row(8, "B"), row(9, "C")];

  it("ro'yxat tartibida, har xabar bir marta", async () => {
    const { store, done, claim } = makeStore(queue, async () => [1, 8, 9, 2, 3, 4, 5, 6, 7]);
    expect(await run(store)).toMatchObject({ claimed: 9, done: 9 });
    expect(done).toEqual([1, 8, 9, 2, 3, 4, 5, 6, 7]);
    expect(claim.mock.calls[0]![3]).toEqual([1, 8, 9]);
    // Ro'yxatdan keyin yangi tushganlari ham olinadi
    expect(claim.mock.calls.at(-1)![3]).toBeNull();
  });

  it("boshqa worker olib bo'lgan qism o'tkazib yuboriladi", async () => {
    const { store, done } = makeStore(queue.slice(3), async () => [1, 2, 3, 8, 9, 4]);
    await run(store);
    expect([...done].sort((a, b) => a - b)).toEqual([4, 5, 6, 7, 8, 9]);
  });

  it("ish paytida tushgan boshqa do'kon xabari uzun navbat oxirini kutmaydi", async () => {
    const live = Array.from({ length: 60 }, (_, i) => row(i + 1, "A"));
    const list = vi.fn(async () => {
      const rest = live.filter((item) => !done.includes(item.id));
      const b = rest.filter((item) => item.workspace_id === "B");
      return [...b, ...rest.filter((item) => item.workspace_id === "A")].map((item) => item.id);
    });
    const { store, done, claim } = makeStore(live, list);
    const original = claim.getMockImplementation()!;
    claim.mockImplementation(async (topics, limit, lock, ids) => {
      // Ikkinchi qismdan keyin B do'konning xabari tushdi
      if (claim.mock.calls.length === 2) {
        live.push(row(99, "B"));
        addToQueue(store, row(99, "B"));
      }
      return original(topics, limit, lock, ids);
    });
    await run(store);
    expect(done).toHaveLength(61);
    expect(new Set(done).size).toBe(61);
    expect(done.indexOf(99)).toBeLessThan(20);
  });

  it("hamma xabar boshqa worker qulfida: ro'yxat qayta-qayta o'qilmaydi", async () => {
    const list = vi.fn(async () => [1, 2, 3, 4]);
    const { store, done } = makeStore([], list);
    await run(store);
    expect(done).toEqual([]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("ro'yxat o'qilmasa ham navbat to'xtamaydi", async () => {
    const { store, done } = makeStore(queue, async () => {
      throw new Error("baza");
    });
    await run(store);
    expect(done).toHaveLength(9);
  });
});
