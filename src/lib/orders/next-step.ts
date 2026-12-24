import type { BadgeTone } from "@/components/panel/StatusBadge";

/** Bitta buyurtma — bitta holat: sotuvchi keyin nima qilishini aytadi (matnlar seller.steps da). */
export type OrderStep =
  | "paying"
  | "call"
  | "stopped"
  | "confirm"
  | "ship"
  | "shipped"
  | "delivered"
  | "returned"
  | "cancelled";

const STEP_TONE: Record<OrderStep, BadgeTone> = {
  paying: "blue",
  call: "amber",
  stopped: "amber",
  confirm: "amber",
  ship: "blue",
  shipped: "neutral",
  delivered: "emerald",
  returned: "red",
  cancelled: "neutral",
};

export function getOrderStep(order: { stage: string; fulfillmentStatus: string }): {
  step: OrderStep;
  tone: BadgeTone;
} {
  const step = ((): OrderStep => {
    switch (order.fulfillmentStatus) {
      case "confirmed":
        return "ship";
      case "shipped":
      case "delivered":
      case "returned":
      case "cancelled":
        return order.fulfillmentStatus;
    }
    if (order.stage === "payment_started") return "paying";
    if (order.stage === "placed") return "confirm";
    if (order.stage === "abandoned") return "stopped";
    return "call";
  })();
  return { step, tone: STEP_TONE[step] };
}

const MONTHS = ["yan", "fev", "mar", "apr", "may", "iyn", "iyl", "avg", "sen", "okt", "noy", "dek"];
const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** "bugun 13:00", "kecha 09:15", "13-dek 13:00" (Toshkent) */
export function formatWhen(iso: string, nowMs: number = Date.now()): string {
  const ms = Date.parse(iso) + TASHKENT_OFFSET_MS;
  if (!Number.isFinite(ms)) return "—";
  const at = new Date(ms);
  const time = at.toISOString().slice(11, 16);
  const days = Math.floor((nowMs + TASHKENT_OFFSET_MS) / DAY_MS) - Math.floor(ms / DAY_MS);
  if (days === 0) return `bugun ${time}`;
  if (days === 1) return `kecha ${time}`;
  if (days === -1) return `ertaga ${time}`;
  return `${at.getUTCDate()}-${MONTHS[at.getUTCMonth()]} ${time}`;
}
