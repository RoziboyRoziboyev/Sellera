import type { SupabaseClient } from "@supabase/supabase-js";

export interface AgentTranscriptTurn {
  role: "agent" | "customer";
  text: string;
}

/** Buyurtmadagi oxirgi agent qo'ng'irog'i: Telegram kartasi, panel va kabinet shundan foydalanadi. */
export interface AgentCallView {
  id: string;
  kind: string;
  attempt: number;
  state: string;
  endReason: string | null;
  outcome: string | null;
  errorCode: string | null;
  durationSeconds?: number | null;
  decision: string | null;
  heardAddress: string | null;
  heardNote: string | null;
  callbackText: string | null;
  scheduledAt?: string | null;
  /** 2-urinish navbatda turganda birinchisi nima bilan tugagani */
  previous?: { endReason: string | null; outcome: string | null } | null;
  transcript?: AgentTranscriptTurn[];
  /** describeAgentCall natijasi, sahifalar uchun tayyor */
  summary?: string;
}

const AGENT_CALL_COLUMNS =
  "id, kind, attempt, state, end_reason, outcome, error_code, duration_seconds, decision, heard_address, heard_note, callback_text, scheduled_at";

type Row = Record<string, unknown>;

const str = (value: unknown): string | null => (value ? String(value) : null);

export function parseStoredTranscript(raw: unknown): AgentTranscriptTurn[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): AgentTranscriptTurn[] => {
    const turn = item as Row | null;
    if (typeof turn?.text !== "string" || !turn.text) return [];
    if (turn.role !== "agent" && turn.role !== "customer") return [];
    return [{ role: turn.role, text: turn.text }];
  });
}

export async function loadAgentCallView(
  db: SupabaseClient,
  workspaceId: string,
  orderId: string,
  options: { erased?: boolean; withTranscript?: boolean } = {},
): Promise<AgentCallView | null> {
  const { data, error } = await db
    .from("agent_calls")
    .select(options.withTranscript ? `${AGENT_CALL_COLUMNS}, transcript` : AGENT_CALL_COLUMNS)
    .eq("workspace_id", workspaceId)
    .eq("order_id", orderId)
    .in("state", ["queued", "dialing", "ended", "failed"])
    .order("created_at", { ascending: false })
    .limit(2);
  if (error) throw new Error(`agent_calls: ${error.message}`);

  const rows = (data ?? []) as unknown as Row[];
  const row = rows[0];
  if (!row) return null;
  const first = Number(row.attempt) === 2 && rows[1]?.kind === row.kind ? rows[1] : null;
  const pii = (value: unknown) => (options.erased ? null : str(value));
  const transcript = options.erased ? [] : parseStoredTranscript(row.transcript);

  const view: AgentCallView = {
    id: String(row.id),
    kind: String(row.kind),
    attempt: Number(row.attempt),
    state: String(row.state),
    endReason: str(row.end_reason),
    outcome: str(row.outcome),
    errorCode: str(row.error_code),
    durationSeconds: row.duration_seconds != null ? Number(row.duration_seconds) : null,
    decision: str(row.decision),
    heardAddress: pii(row.heard_address),
    heardNote: pii(row.heard_note),
    callbackText: pii(row.callback_text),
    scheduledAt: str(row.scheduled_at),
    previous: first ? { endReason: str(first.end_reason), outcome: str(first.outcome) } : null,
    // 2-urinish kutilayotgan yoki ketmagan bo'lsa, birinchi suhbat matni ko'rinadi
    transcript:
      transcript.length > 0 || options.erased
        ? transcript
        : parseStoredTranscript(first?.transcript),
  };
  return { ...view, summary: describeAgentCall(view, Date.now()) };
}

function formatRetryTime(iso: string, nowMs: number): string {
  const part = (ms: number, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tashkent", ...options }).format(ms);
  const at = Date.parse(iso);
  const day: Intl.DateTimeFormatOptions = { year: "numeric", month: "2-digit", day: "2-digit" };
  const time = part(at, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return part(at, day) === part(nowMs, day) ? time : `ertaga ${time}`;
}

const isNoAnswer = (reason: string | null) => reason === "no_answer" || reason === "busy";

/** Agent holati bitta gapda. Eshitilgan matnlar qo'shilmaydi: ularni chaqiruvchi o'zi ko'rsatadi. */
export function describeAgentCall(call: AgentCallView, nowMs: number): string {
  // Javob saqlangan bo'lsa, u qo'ng'iroq holatidan ustun
  if (call.decision === "confirmed") return "🤖 Agent: xaridor rozi";
  if (call.decision === "refused") return "🤖 Agent: rad etdi";
  if (call.decision === "callback") return "🤖 Agent: keyinroq so'radi";
  if (call.decision === "do_not_call") return "🤖 Agent: boshqa qo'ng'iroq qilmaslikni so'radi";

  if (call.state === "queued" && call.attempt === 2 && call.previous && call.scheduledAt) {
    const why = isNoAnswer(call.previous.endReason) ? "javob bermadi" : "suhbat uzildi";
    return `🤖 Agent: ${why} (1/2). Qayta qo'ng'iroq: ${formatRetryTime(call.scheduledAt, nowMs)}`;
  }
  if (call.state === "queued" || call.state === "dialing") return "🤖 Agent qo'ng'iroq qilmoqda…";
  if (call.state === "failed" && isNoAnswer(call.endReason)) {
    return `🤖 Agent: javob bermadi (${call.attempt}/2)`;
  }
  if (call.state === "ended") return "🤖 Agent gaplashdi, natija aniq emas. Yozuvni tinglang";
  return "🤖 Agent qo'ng'iroq qila olmadi";
}
