import { describe, expect, it, vi } from "vitest";
import {
  formatAgeSeconds,
  parseRequeueArgs,
  runOutboxRequeue,
  type OutboxOpsStore,
  type OutboxRequeueRow,
} from "@/lib/outbox/ops";

function makeRow(overrides: Partial<OutboxRequeueRow> = {}): OutboxRequeueRow {
  return {
    id: 1,
    topic: "telegram.send",
    order_id: "ord-1",
    attempts: 8,
    last_error: "500 Internal",
    created_at: "2026-12-06T10:00:00.000Z",
    requeued: false,
    ...overrides,
  };
}

describe("outbox:requeue va outbox:status yordamchilari", () => {
  it("parseRequeueArgs --id va --topic ni to'g'ri ajratadi", () => {
    expect(parseRequeueArgs(["--id", "12,15"])).toEqual({
      ids: [12, 15],
      topic: undefined,
      since: undefined,
      includeCrm: false,
      apply: false,
    });

    expect(
      parseRequeueArgs([
        "--topic",
        "telegram.send",
        "--since",
        "2026-12-06T00:00:00Z",
        "--apply",
      ]),
    ).toEqual({
      ids: undefined,
      topic: "telegram.send",
      since: "2026-12-06T00:00:00Z",
      includeCrm: false,
      apply: true,
    });

    expect(() => parseRequeueArgs([])).toThrow();
    expect(() => parseRequeueArgs(["--id", "abc"])).toThrow();
    expect(() =>
      parseRequeueArgs(["--topic", "telegram.send", "--since", "not-a-date"]),
    ).toThrow();
  });

  it("default holatda dry-run ishlaydi (apply=false)", async () => {
    const requeueDead = vi.fn(async () => [makeRow({ requeued: false })]);
    const store: OutboxOpsStore = {
      getStatusSummary: vi.fn(async () => []),
      requeueDead,
    };

    const res = await runOutboxRequeue(store, { topic: "telegram.send" });

    expect(res.mode).toBe("dry-run");
    expect(requeueDead).toHaveBeenCalledWith({
      topic: "telegram.send",
      includeCrm: false,
      apply: false,
    });
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]?.requeued).toBe(false);
  });

  it("--apply berilganda apply=true bilan chaqiradi", async () => {
    const requeueDead = vi.fn(async () => [makeRow({ requeued: true, attempts: 0 })]);
    const store: OutboxOpsStore = {
      getStatusSummary: vi.fn(async () => []),
      requeueDead,
    };

    const res = await runOutboxRequeue(store, { ids: [1], apply: true });

    expect(res.mode).toBe("apply");
    expect(requeueDead).toHaveBeenCalledWith({
      ids: [1],
      includeCrm: false,
      apply: true,
    });
    expect(res.rows[0]?.requeued).toBe(true);
  });

  it("crm.* topic uchun --include-crm berilmasa bazaga so'rov yubormaydi", async () => {
    const requeueDead = vi.fn(async () => []);
    const store: OutboxOpsStore = {
      getStatusSummary: vi.fn(async () => []),
      requeueDead,
    };

    const res = await runOutboxRequeue(store, {
      topic: "crm.upsert",
      apply: true,
    });

    expect(res.crmSkippedNote).toBe(true);
    expect(res.rows).toEqual([]);
    expect(requeueDead).not.toHaveBeenCalled();
  });

  it("formatAgeSeconds vaqtni o'qiladigan ko'rinishga o'tkazadi", () => {
    expect(formatAgeSeconds(null)).toBe("-");
    expect(formatAgeSeconds(45)).toBe("45s");
    expect(formatAgeSeconds(125)).toBe("2m 5s");
    expect(formatAgeSeconds(3700)).toBe("1h 1m");
    expect(formatAgeSeconds(90000)).toBe("1d 1h");
  });
});
