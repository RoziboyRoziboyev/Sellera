import { parseArgs } from "node:util";

export interface OutboxRpcClient {
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export interface OutboxStatusRow {
  topic: string;
  status: string;
  row_count: number;
  oldest_pending_age_sec: number | null;
}

export interface OutboxRequeueRow {
  id: number;
  topic: string;
  order_id: string | null;
  attempts: number;
  last_error: string | null;
  created_at: string;
  requeued: boolean;
}

export interface RequeueOptions {
  ids?: number[];
  topic?: string;
  since?: string;
  includeCrm?: boolean;
  apply?: boolean;
}

export interface OutboxOpsStore {
  getStatusSummary(): Promise<OutboxStatusRow[]>;
  requeueDead(opts: RequeueOptions): Promise<OutboxRequeueRow[]>;
}

export function createSupabaseOutboxOpsStore(
  db: OutboxRpcClient,
): OutboxOpsStore {
  return {
    async getStatusSummary() {
      const { data, error } = await db.rpc("outbox_status_summary");
      if (error) {
        throw new Error(`outbox_status_summary xatosi: ${error.message}`);
      }
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
        topic: String(row.topic),
        status: String(row.status),
        row_count: Number(row.row_count ?? 0),
        oldest_pending_age_sec:
          row.oldest_pending_age_sec != null
            ? Number(row.oldest_pending_age_sec)
            : null,
      }));
    },

    async requeueDead(opts) {
      const { data, error } = await db.rpc("outbox_requeue_dead", {
        p_ids: opts.ids && opts.ids.length > 0 ? opts.ids : null,
        p_topic: opts.topic?.trim() || null,
        p_since: opts.since?.trim() || null,
        p_include_crm: Boolean(opts.includeCrm),
        p_apply: Boolean(opts.apply),
      });
      if (error) {
        throw new Error(`outbox_requeue_dead xatosi: ${error.message}`);
      }
      return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
        id: Number(row.id),
        topic: String(row.topic),
        order_id: row.order_id ? String(row.order_id) : null,
        attempts: Number(row.attempts ?? 0),
        last_error: row.last_error ? String(row.last_error) : null,
        created_at: String(row.created_at),
        requeued: Boolean(row.requeued),
      }));
    },
  };
}

export function parseRequeueArgs(argv: string[]): RequeueOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      id: { type: "string", multiple: true },
      topic: { type: "string" },
      since: { type: "string" },
      "include-crm": { type: "boolean", default: false },
      apply: { type: "boolean", default: false },
    },
  });

  const ids: number[] = [];
  for (const raw of values.id ?? []) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const num = Number(trimmed);
      if (!Number.isInteger(num) || num <= 0) {
        throw new Error(`Noto'g'ri --id qiymati: ${trimmed}`);
      }
      ids.push(num);
    }
  }

  const topic = values.topic?.trim() || undefined;
  const sinceRaw = values.since?.trim() || undefined;
  if (sinceRaw && Number.isNaN(Date.parse(sinceRaw))) {
    throw new Error(`Noto'g'ri --since ISO sana: ${sinceRaw}`);
  }

  if (ids.length === 0 && !topic) {
    throw new Error("Kamida --id <n> yoki --topic <t> berilishi shart");
  }

  return {
    ids: ids.length > 0 ? ids : undefined,
    topic,
    since: sinceRaw,
    includeCrm: Boolean(values["include-crm"]),
    apply: Boolean(values.apply),
  };
}

export async function runOutboxRequeue(
  store: OutboxOpsStore,
  opts: RequeueOptions,
): Promise<{
  mode: "dry-run" | "apply";
  rows: OutboxRequeueRow[];
  crmSkippedNote: boolean;
}> {
  const includeCrm = Boolean(opts.includeCrm);
  const apply = Boolean(opts.apply);

  // crm.* yozuvlarga alohida --include-crm bayrog'isiz tegilmaydi
  if (!includeCrm && opts.topic?.startsWith("crm.")) {
    return {
      mode: apply ? "apply" : "dry-run",
      rows: [],
      crmSkippedNote: true,
    };
  }

  const rows = await store.requeueDead({
    ...opts,
    includeCrm,
    apply,
  });

  return {
    mode: apply ? "apply" : "dry-run",
    rows,
    crmSkippedNote: !includeCrm,
  };
}

export function formatAgeSeconds(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return "-";
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (mins < 60) return `${mins}m ${remSec}s`;
  const hours = Math.floor(mins / 60);
  const remMin = mins % 60;
  if (hours < 24) return `${hours}h ${remMin}m`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return `${days}d ${remHours}h`;
}
