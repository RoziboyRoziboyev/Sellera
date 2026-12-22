/**
 * Kiruvchi webhook tanasini xavfsiz o'qish va `webhook_logs` ga yozish chegaralari.
 * Imzo tekshirilmagan so'rovni istalgan odam yuborishi mumkin, shuning uchun
 * uning tanasi va sarlavhalari bazani to'ldirib qo'ymasligi kerak.
 */
export const WEBHOOK_MAX_BODY_BYTES = 256 * 1024;
export const ATMOS_MAX_BODY_BYTES = 16 * 1024;
export const UNTRUSTED_LOG_BODY_BYTES = 4 * 1024;

const PREVIEW_CHARS = 1024;
const HEADER_VALUE_CHARS = 256;
const HEADER_COUNT = 40;

export type WebhookBody =
  | { kind: "json"; value: unknown; bytes: number; text: string }
  | { kind: "invalid"; bytes: number; text: string }
  | { kind: "too_large"; bytes: number; text: string };

/** Tanani oqim bilan o'qiydi va `maxBytes` dan oshishi bilan to'xtaydi. */
export async function readWebhookBody(
  request: Request,
  maxBytes: number,
): Promise<WebhookBody> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let tooLarge = false;

  try {
    const reader = request.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        chunks.push(value.subarray(0, PREVIEW_CHARS));
        tooLarge = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
  } catch {
    return { kind: "invalid", bytes, text: "" };
  }

  const text = new TextDecoder().decode(Buffer.concat(chunks));
  if (tooLarge) return { kind: "too_large", bytes, text };
  if (!text) return { kind: "json", value: {}, bytes, text };
  try {
    return { kind: "json", value: JSON.parse(text) as unknown, bytes, text };
  } catch {
    return { kind: "invalid", bytes, text };
  }
}

/** `webhook_logs.body` uchun qiymat: katta tana o'rniga qisqa boshlanishi yoziladi. */
export function webhookLogBody(body: WebhookBody, maxLogBytes: number): unknown {
  if (body.kind === "invalid") return { raw_invalid: true };
  if (body.kind === "json" && body.bytes <= maxLogBytes) return body.value;
  return {
    truncated: true,
    bytes: body.bytes,
    // Postgres jsonb NUL belgini qabul qilmaydi.
    preview: body.text.slice(0, PREVIEW_CHARS).replaceAll("\u0000", ""),
  };
}

export function limitLogHeaders(
  headers: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers)
      .slice(0, HEADER_COUNT)
      .map(([key, value]) => [
        key.slice(0, HEADER_VALUE_CHARS),
        value.slice(0, HEADER_VALUE_CHARS),
      ]),
  );
}
