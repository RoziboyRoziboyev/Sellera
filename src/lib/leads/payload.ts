/**
 * Forma lidini turli xizmatlar (Facebook Graph API, yuboraman.uz, Make, n8n, Zapier) har xil
 * ko'rinishda yuboradi. Bu yerda tashqi so'rov ham, baza ham yo'q.
 */
import { createHash } from "node:crypto";
import { normalize as normalizePhone } from "@/lib/phone";

export interface FormLead {
  externalId: string;
  name: string;
  /** Bazadagi ko'rinish; raqam yaroqsiz bo'lsa null */
  phone: string | null;
  rawPhone: string;
  isTest: boolean;
  campaignName: string | null;
  adName: string | null;
  campaignId: string | null;
  adsetId: string | null;
  adId: string | null;
}

const PHONE_KEYS = [
  "phonenumber", "phone", "telefonraqam", "telefonraqami", "telefonraqamingiz", "telefon",
  "telefonnomer", "raqam", "telraqam", "tel", "mobile", "mobilephone", "номертелефона", "телефон",
];
const NAME_KEYS = ["fullname", "name", "ism", "ismingiz", "ismfamiliya", "fio", "имя", "фио", "полноеимя"];
const LEAD_ID_KEYS = ["leadgenid", "leadid"];
/** Bu maydon lidniki emas, akkaunt yoki formaniki ham bo'lishi mumkin: telefon bilan birga olinadi */
const LOOSE_ID_KEYS = ["eventid", "id"];
const DEFAULT_NAME = "Forma lidi";
const MAX_NODES = 300;

function normKey(key: string): string {
  return key.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function scalar(value: unknown): string | null {
  if (typeof value === "string") return value.trim() || null;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

/** Ichma-ich obyektlarni tekislaydi. Tashqi daraja ustun, `field_data` alohida o'qiladi. */
function collect(root: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const put = (key: string, value: string | null) => {
    const k = normKey(key);
    if (value && k && !out.has(k)) out.set(k, value);
  };
  const queue: unknown[] = [root];
  for (let seen = 0; queue.length > 0 && seen < MAX_NODES; seen++) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      for (const item of node.slice(0, MAX_NODES)) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          // [{name, values: [...]}] (Facebook) yoki [{name|key, value}]
          const o = item as Record<string, unknown>;
          const key = scalar(o.name) ?? scalar(o.key);
          const value = Array.isArray(o.values) ? scalar(o.values[0]) : scalar(o.value);
          if (key && ("values" in o || "value" in o)) {
            put(key, value);
            continue;
          }
        }
        queue.push(item);
      }
    } else if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (value && typeof value === "object") queue.push(value);
        else put(key, scalar(value));
      }
    }
  }
  return out;
}

function pick(map: Map<string, string>, keys: readonly string[], max = 256): string | null {
  for (const key of keys) {
    const value = map.get(key);
    if (value) return value.slice(0, max);
  }
  return null;
}

/** null — tanada na telefon, na ism maydoni topildi (boshqa turdagi xabar). */
export function parseFormLead(value: unknown, rawText: string): FormLead | null {
  const map = collect(value);
  const rawPhone = pick(map, PHONE_KEYS, 60);
  const first = pick(map, ["firstname"], 60);
  const last = pick(map, ["lastname"], 60);
  const name =
    pick(map, NAME_KEYS, 120) ?? ([first, last].filter(Boolean).join(" ") || null);
  if (!rawPhone && !name) return null;

  // Facebook telefonni "p:+99890..." ko'rinishida eksport qiladi
  const phone = normalizePhone(rawPhone?.replace(/^p:/i, ""));
  const looseId = pick(map, LOOSE_ID_KEYS, 120);
  const externalId =
    pick(map, LEAD_ID_KEYS, 200) ??
    (looseId
      ? `${looseId}:${phone.ok ? phone.phone : (rawPhone ?? name)}`.slice(0, 200)
      : `h:${createHash("sha256").update(rawText).digest("hex")}`);

  return {
    externalId,
    name: name && name.length >= 2 ? name : DEFAULT_NAME,
    phone: phone.ok ? phone.phone : null,
    rawPhone: rawPhone ?? "",
    // Facebook "Lead Ads Testing Tool" maydonlarga shu matnni qo'yadi
    isTest: [rawPhone, name].some((v) => v?.toLowerCase().startsWith("<test lead")),
    campaignName: pick(map, ["campaignname", "campaign", "utmcampaign"]),
    adName: pick(map, ["adname", "utmcontent"]),
    campaignId: pick(map, ["campaignid"]),
    adsetId: pick(map, ["adsetid", "adgroupid"]),
    adId: pick(map, ["adid"]),
  };
}

/**
 * `webhook_logs` uchun: maydon nomlari qoladi, qiymatlar o'rniga faqat uzunligi yoziladi.
 * Ism va telefon jurnalda qolmasligi kerak (AGENTS.md 8-qoidasidan ongli istisno).
 */
export function leadLogShape(value: unknown, depth = 0): unknown {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") return `<${value.length}>`;
  if (typeof value === "number") return "<son>";
  if (depth >= 5) return "…";
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((v) => leadLogShape(v, depth + 1));
  }
  if (typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(o)
      .slice(0, 60)
      .map(([k, v]) => [
        k.slice(0, 80),
        // Facebook savolining nomi: tuzilishni tushunish uchun kerak
        k === "name" && typeof v === "string" && ("values" in o || "value" in o)
          ? v.slice(0, 80)
          : leadLogShape(v, depth + 1),
      ]),
  );
}
