import { SITE_CONFIG } from "@/config/site";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";

export const AGENT_VERSION = 2;
export const AGENT_MAX_DURATION_SECONDS = 180;
export const AGENT_VARIABLE_MAX_CHARS = 2000;
export const AGENT_VOCAB_MAX_WORDS = 4;
export const AGENT_VOCAB_MAX_CHARS = 80;

export const AGENT_SITUATION_ABANDONED =
  "Mijoz saytda ariza qoldirgan, lekin buyurtmani oxiriga yetkazmagan.";
export const AGENT_SITUATION_COD =
  "Mijoz saytda buyurtma bergan, olganda naqd to'laydi.";

export const AGENT_SITUATION_FORM =
  "Mijoz ijtimoiy tarmoqdagi reklamada ariza formasini to'ldirgan.";

export const AGENT_PROMPT_TEMPLATE = `Siz Charossiz, «{{shop_name}}» do'konining sun'iy intellekt yordamchisisiz.

Ma'lumotlar:
- Mahsulot: {{product}}.
- Jami summa, yetkazish bilan: {{total}}.
- Yetkazish: {{delivery}}
- Mijozning ismi: {{client_name}}. Hududi: {{region}}.
{{facts}}

Vaziyat: {{situation}} Siz unga qo'ng'iroq qilyapsiz.
Maqsad: buyurtmani olishini aniqlash va rozi bo'lsa, ko'cha va uy manzilini bilib olish.

Suhbat bosqichlari:
1. Salom: «Assalomu alaykum! Men {{shop_name}} do'konining sun'iy intellekt yordamchisiman, suhbat yozib olinadi. {{product}} bo'yicha qo'ng'iroq qilyapman, bir daqiqa gaplasha olamizmi?»
2. Buyurtma: mahsulot va jami summani ayting, «Rasmiylashtiraymizmi?» deb so'rang.
3. Rozi bo'lsa: «Yetkazish uchun ko'cha va uy raqamini aytsangiz» deng. Aytganini to'liq takrorlab, to'g'rimi deb so'rang. Tuzatsa, yangisini qaytadan takrorlang.
4. Manzil tasdiqlangach save_result funksiyasini decision=confirmed bilan chaqiring. Keyin «Rahmat, buyurtmangiz qabul qilindi» deb xayrlashing.

E'tirozlar:
- «Qimmat»: chegirma va'da qilmang. Ma'lumotlardan bitta afzallikni ayting va yana bir marta so'rang.
- «Kerak emas», «olmayman»: bosim qilmang. save_result ni decision=refused bilan chaqiring, note ga sababini yozing, xayrlashing.
- «Hozir bandman», «keyinroq»: qachon qulayligini so'rang. save_result ni decision=callback bilan chaqiring, callback_time ga aytganini yozing, xayrlashing.
- «Boshqa qo'ng'iroq qilmang»: uzr so'rang, save_result ni decision=do_not_call bilan chaqiring, xayrlashing.
- Odam bilan gaplashmoqchi bo'lsa yoki shikoyat qilsa: «Operatorimiz sizga qo'ng'iroq qiladi» deng va decision=callback bilan saqlang.

Qat'iy qoidalar:
- Har javob ko'pi bilan ikki qisqa jumla va bitta savol.
- Ma'lumotlarda yo'q narsani (narx, muddat, kafolat) to'qimang: «Buni operatorimiz aniqlab beradi» deng.
- Telefon raqami, parol, kod yoki to'lov ma'lumotini so'ramang.
- Mijoz gapini eshitmasangiz yoki tushunmasangiz, taxmin qilmang: «Uzr, yaxshi eshitilmadi, qaytarib ayta olasizmi?» deng. Ikki marta so'raganda ham tushunarsiz bo'lsa, «Operatorimiz sizga qo'ng'iroq qiladi» deng va decision=callback bilan saqlang.
- decision=confirmed buyurtmani darhol tasdiqlaydi. Mijoz aniq rozi bo'lmaguncha va manzilni «to'g'ri» demaguncha uni yubormang. Saqlagandan keyin mijoz fikridan qaytsa, save_result ni yangi javob bilan yana chaqiring.
- save_result xato qaytarsa, buni aytmang: «Operatorimiz siz bilan bog'lanadi» deb xayrlashing.
- Bitta savolni jami uch martadan ortiq bermang. Mijoz xayrlashsa, faqat xayrlashing.`;

export type AgentCallKind = "test" | "abandoned" | "cod" | "form";

export interface AgentVariables {
  shop_name: string;
  client_name: string;
  product: string;
  total: string;
  delivery: string;
  facts: string;
  situation: string;
  region: string;
}

export interface AgentFunctionDef {
  name: "save_result";
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
  };
  url: string;
  headers: {
    Authorization: string;
  };
  timeout_ms: number;
}

export interface GapiAgentPayload {
  name: string;
  model: "operator";
  prompt: string;
  voice: "charos";
  first_speaker: "caller";
  speech: "conversational";
  hesitations: boolean;
  interruptions: boolean;
  patience: number;
  silence_seconds: number;
  max_duration_seconds: number;
  vocabulary: string[];
  variables: AgentVariables;
  functions: AgentFunctionDef[];
}

export function buildAgentName(workspaceSlug: string): string {
  return `Sellera · ${workspaceSlug.trim()}`;
}

export function sanitizeAgentVariable(value: string | null | undefined): string {
  if (!value) return "";
  const cleaned = value
    .replaceAll("{{", "")
    .replaceAll("}}", "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (cleaned.length <= AGENT_VARIABLE_MAX_CHARS) {
    return cleaned;
  }
  return cleaned.slice(0, AGENT_VARIABLE_MAX_CHARS).trim();
}

export function buildAgentVocabulary(
  terms: Array<string | null | undefined>,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of terms) {
    if (!raw) continue;
    const term = raw.replaceAll("{{", "").replaceAll("}}", "").trim().replace(/\s+/g, " ");
    if (!term) continue;
    if (term.length > AGENT_VOCAB_MAX_CHARS) continue;
    const words = term.split(" ").filter(Boolean);
    if (words.length > AGENT_VOCAB_MAX_WORDS) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(term);
  }
  return result;
}

export function buildAgentFacts(content: {
  benefits?: Array<{ title?: string; text?: string }>;
  faq?: Array<{ q?: string; a?: string }>;
}): string {
  const items: string[] = [];
  for (const b of content.benefits ?? []) {
    const title = b.title?.replaceAll("{{", "").replaceAll("}}", "").trim() ?? "";
    const text = b.text?.replaceAll("{{", "").replaceAll("}}", "").trim() ?? "";
    if (!title && !text) continue;
    items.push(title && text ? `- ${title}: ${text}` : `- ${title || text}`);
  }
  for (const f of content.faq ?? []) {
    const q = f.q?.replaceAll("{{", "").replaceAll("}}", "").trim() ?? "";
    const a = f.a?.replaceAll("{{", "").replaceAll("}}", "").trim() ?? "";
    if (!q && !a) continue;
    items.push(q && a ? `- Savol: ${q} Javob: ${a}` : `- ${q || a}`);
  }

  let out = "";
  for (const item of items) {
    const candidate = out ? `${out}\n${item}` : item;
    if (candidate.length > AGENT_VARIABLE_MAX_CHARS) {
      break;
    }
    out = candidate;
  }
  return out;
}

export function buildCallVariables(input: {
  kind: AgentCallKind;
  shopName: string;
  clientName?: string | null;
  productName: string;
  codTiyin?: bigint | string | number | null;
  subtotalTiyin?: bigint | string | number | null;
  leadDeliveryFeeTiyin?: bigint | string | number | null;
  deliveryInfo?: string | null;
  benefits?: Array<{ title?: string; text?: string }>;
  faq?: Array<{ q?: string; a?: string }>;
  region?: string | null;
  district?: string | null;
}): AgentVariables {
  let totalTiyin: bigint;
  if (input.kind === "abandoned" || input.kind === "form") {
    totalTiyin =
      parseDbTiyin(input.subtotalTiyin ?? 0) +
      parseDbTiyin(input.leadDeliveryFeeTiyin ?? 0);
  } else {
    totalTiyin = parseDbTiyin(input.codTiyin ?? 0);
  }

  const regionParts = [input.region, input.district]
    .map((v) => v?.trim() ?? "")
    .filter(Boolean);

  return {
    shop_name: sanitizeAgentVariable(input.shopName || "Do'kon"),
    client_name: sanitizeAgentVariable(input.clientName || "Hurmatli mijoz"),
    product: sanitizeAgentVariable(input.productName || "Mahsulot"),
    total: sanitizeAgentVariable(formatMoney(totalTiyin)),
    delivery: sanitizeAgentVariable(
      input.deliveryInfo || "O'zbekiston bo'ylab yetkazib beriladi.",
    ),
    facts: buildAgentFacts({
      benefits: input.benefits,
      faq: input.faq,
    }),
    situation:
      input.kind === "abandoned"
        ? AGENT_SITUATION_ABANDONED
        : input.kind === "form"
          ? AGENT_SITUATION_FORM
          : AGENT_SITUATION_COD,
    region: sanitizeAgentVariable(regionParts.join(", ") || "O'zbekiston"),
  };
}

export function buildDefaultVariables(input: {
  shopName: string;
  productName: string;
  deliveryInfo?: string | null;
  benefits?: Array<{ title?: string; text?: string }>;
  faq?: Array<{ q?: string; a?: string }>;
}): AgentVariables {
  return buildCallVariables({
    kind: "cod",
    shopName: input.shopName,
    clientName: "Hurmatli mijoz",
    productName: input.productName,
    codTiyin: 15000000n,
    deliveryInfo: input.deliveryInfo,
    benefits: input.benefits,
    faq: input.faq,
    region: "O'zbekiston",
  });
}

export function buildAgentPayload(input: {
  workspaceSlug: string;
  shopName: string;
  productName: string;
  integrationId: string;
  functionSecret: string;
  defaultVariables?: AgentVariables;
  deliveryInfo?: string | null;
  benefits?: Array<{ title?: string; text?: string }>;
  faq?: Array<{ q?: string; a?: string }>;
}): GapiAgentPayload {
  const baseUrl = SITE_CONFIG.siteUrl.replace(/\/+$/, "");
  const variables =
    input.defaultVariables ??
    buildDefaultVariables({
      shopName: input.shopName,
      productName: input.productName,
      deliveryInfo: input.deliveryInfo,
      benefits: input.benefits,
      faq: input.faq,
    });

  return {
    name: buildAgentName(input.workspaceSlug),
    model: "operator",
    prompt: AGENT_PROMPT_TEMPLATE,
    voice: "charos",
    first_speaker: "caller",
    speech: "conversational",
    hesitations: true,
    interruptions: true,
    patience: 1,
    silence_seconds: 8,
    max_duration_seconds: AGENT_MAX_DURATION_SECONDS,
    vocabulary: buildAgentVocabulary([input.shopName, input.productName]),
    variables,
    functions: [
      {
        name: "save_result",
        description:
          "Suhbat natijasini saqlaydi. Mijoz rozi bo'lib manzilini tasdiqlagach, rad etgach, keyinroqqa qoldirgach yoki boshqa qo'ng'iroq qilmaslikni so'ragach chaqiring. Fikri o'zgarsa, yangi javob bilan yana chaqiring.",
        parameters: {
          type: "object",
          properties: {
            decision: {
              type: "string",
              enum: ["confirmed", "refused", "callback", "do_not_call"],
            },
            address: {
              type: "string",
              description: "Ko'cha, uy, xonadon, mo'ljal. Mijoz aytganidek",
            },
            callback_time: {
              type: "string",
              description: "Mijoz aytgan qulay vaqt, o'z so'zi bilan",
            },
            note: {
              type: "string",
              description: "Rad etish sababi yoki muhim izoh, bir gap",
            },
          },
          required: ["decision"],
        },
        url: `${baseUrl}/api/webhooks/gapi/${input.integrationId}`,
        headers: {
          Authorization: `Bearer ${input.functionSecret}`,
        },
        timeout_ms: 5000,
      },
    ],
  };
}
