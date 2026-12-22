import { createHmac } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { parseDbTiyin } from "@/lib/money";

export const CRM_WEBHOOK_MAX_URL_LENGTH = 500;
export const CRM_WEBHOOK_TIMEOUT_MS = 5_000;
export const CRM_WEBHOOK_MAX_RESPONSE_BYTES = 4 * 1024;

const BLOCKED_IP_LIST = (() => {
  const list = new BlockList();
  // IPv4 maxsus va ichki diapazonlar
  list.addSubnet("0.0.0.0", 8, "ipv4");
  list.addSubnet("10.0.0.0", 8, "ipv4");
  list.addSubnet("100.64.0.0", 10, "ipv4"); // CGNAT
  list.addSubnet("127.0.0.0", 8, "ipv4"); // loopback
  list.addSubnet("169.254.0.0", 16, "ipv4"); // link-local / cloud metadata
  list.addSubnet("172.16.0.0", 12, "ipv4");
  list.addSubnet("192.0.0.0", 24, "ipv4");
  list.addSubnet("192.0.2.0", 24, "ipv4");
  list.addSubnet("192.168.0.0", 16, "ipv4");
  list.addSubnet("198.18.0.0", 15, "ipv4");
  list.addSubnet("198.51.100.0", 24, "ipv4");
  list.addSubnet("203.0.113.0", 24, "ipv4");
  list.addSubnet("224.0.0.0", 4, "ipv4"); // multicast
  list.addSubnet("240.0.0.0", 4, "ipv4"); // reserved

  // IPv6 maxsus va ichki diapazonlar
  list.addSubnet("::", 128, "ipv6");
  list.addSubnet("::1", 128, "ipv6");
  list.addSubnet("64:ff9b::", 96, "ipv6");
  list.addSubnet("100::", 64, "ipv6");
  list.addSubnet("2001::", 32, "ipv6");
  list.addSubnet("2001:db8::", 32, "ipv6");
  list.addSubnet("2002::", 16, "ipv6");
  list.addSubnet("fc00::", 7, "ipv6");
  list.addSubnet("fe80::", 10, "ipv6");
  list.addSubnet("ff00::", 8, "ipv6");
  return list;
})();

function extractMappedIpv4(ip: string): string | null {
  const lower = ip.toLowerCase();
  if (!lower.startsWith("::ffff:")) return null;
  const tail = lower.slice("::ffff:".length);
  if (isIP(tail) === 4) return tail;
  const hexParts = tail.split(":");
  if (hexParts.length === 2) {
    const hi = Number.parseInt(hexParts[0]!, 16);
    const lo = Number.parseInt(hexParts[1]!, 16);
    if (
      Number.isInteger(hi) &&
      Number.isInteger(lo) &&
      hi >= 0 &&
      hi <= 0xffff &&
      lo >= 0 &&
      lo <= 0xffff
    ) {
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  return null;
}

export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim();
  const zoneIdx = ip.indexOf("%");
  const clean = zoneIdx >= 0 ? ip.slice(0, zoneIdx) : ip;
  const kind = isIP(clean);
  if (kind === 0) return true;
  if (kind === 4) {
    return BLOCKED_IP_LIST.check(clean, "ipv4");
  }
  if (BLOCKED_IP_LIST.check(clean, "ipv6")) {
    return true;
  }
  const mapped = extractMappedIpv4(clean);
  if (mapped) {
    return BLOCKED_IP_LIST.check(mapped, "ipv4");
  }
  return false;
}

export function validateCrmWebhookUrl(
  rawUrl: string,
): { ok: true; url: URL; normalized: string } | { ok: false; error: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, error: "Webhook manzilini kiriting" };
  }
  if (trimmed.length > CRM_WEBHOOK_MAX_URL_LENGTH) {
    return {
      ok: false,
      error: `Webhook manzili ${CRM_WEBHOOK_MAX_URL_LENGTH} belgidan oshmasin`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Webhook manzili noto'g'ri formatda" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Faqat https:// manzillar qabul qilinadi" };
  }
  if (parsed.port && parsed.port !== "443") {
    return { ok: false, error: "Faqat standart 443-port ruxsat etilgan" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Manzilda login yoki parol bo'lmasligi kerak" };
  }

  const host = parsed.hostname.toLowerCase();
  const unbracketed =
    host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;

  if (
    !unbracketed ||
    unbracketed === "localhost" ||
    unbracketed.endsWith(".localhost") ||
    unbracketed.endsWith(".")
  ) {
    return { ok: false, error: "Bu hostga ruxsat berilmagan" };
  }

  if (isIP(unbracketed) !== 0) {
    return { ok: false, error: "IP manzil emas, domen nomini kiriting" };
  }

  return { ok: true, url: parsed, normalized: parsed.toString() };
}

export interface VerifiedAddress {
  address: string;
  family: 4 | 6;
}

export type LookupAllFn = (
  hostname: string,
) => Promise<{ address: string; family: number }[]>;

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  if (timeoutMs <= 0) {
    throw new Error(timeoutMessage);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function resolveAndVerifyPublicAddresses(
  hostname: string,
  opts?: { lookupImpl?: LookupAllFn; timeoutMs?: number },
): Promise<VerifiedAddress[]> {
  const timeoutMs = opts?.timeoutMs ?? CRM_WEBHOOK_TIMEOUT_MS;
  const lookupFn: LookupAllFn =
    opts?.lookupImpl ?? ((h) => dnsLookup(h, { all: true }));

  const records = await withTimeout(
    lookupFn(hostname),
    timeoutMs,
    "CRM DNS vaqti tugadi",
  );
  if (!records || records.length === 0) {
    throw new Error("CRM domeni IP manzilga yechilmadi");
  }

  const verified: VerifiedAddress[] = [];
  for (const rec of records) {
    if (isBlockedIp(rec.address)) {
      throw new Error("CRM domeni ruxsat etilmagan ichki IP manzilni ko'rsatmoqda");
    }
    const family = rec.family === 6 || isIP(rec.address) === 6 ? 6 : 4;
    verified.push({ address: rec.address, family });
  }
  return verified;
}

export function signCrmWebhookPayload(
  secret: string,
  timestampSec: number,
  body: string,
): string {
  const hex = createHmac("sha256", secret)
    .update(`${timestampSec}.${body}`, "utf8")
    .digest("hex");
  return `v1=${hex}`;
}

export function formatCrmMoney(tiyinInput: string | number | bigint): string {
  const tiyin = parseDbTiyin(tiyinInput);
  const sign = tiyin < 0n ? "-" : "";
  const abs = tiyin < 0n ? -tiyin : tiyin;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, "0");
  return `${sign}${whole}.${frac}`;
}

export function maskCrmUrlDomain(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    return u.hostname || null;
  } catch {
    return null;
  }
}

export interface CrmHttpsRequestFn {
  (
    options: https.RequestOptions,
    callback: (res: {
      statusCode?: number;
      on: (event: string, listener: (chunk?: unknown) => void) => void;
      destroy: () => void;
    }) => void,
  ): {
    on: (event: string, listener: (err: Error) => void) => void;
    write: (chunk: string) => void;
    end: () => void;
    destroy: (err?: Error) => void;
  };
}

export async function sendCrmWebhookRequest(input: {
  url: string;
  body: string;
  eventId: string;
  timestampSec: number;
  secret: string;
  timeoutMs?: number;
  lookupImpl?: LookupAllFn;
  requestImpl?: CrmHttpsRequestFn;
}): Promise<{ statusCode: number }> {
  const check = validateCrmWebhookUrl(input.url);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const totalTimeoutMs = input.timeoutMs ?? CRM_WEBHOOK_TIMEOUT_MS;
  const startedAt = Date.now();
  const addresses = await resolveAndVerifyPublicAddresses(check.url.hostname, {
    lookupImpl: input.lookupImpl,
    timeoutMs: totalTimeoutMs,
  });

  const elapsed = Date.now() - startedAt;
  const remainingMs = totalTimeoutMs - elapsed;
  if (remainingMs <= 0) {
    throw new Error("CRM so'rov vaqti tugadi");
  }

  const signature = signCrmWebhookPayload(
    input.secret,
    input.timestampSec,
    input.body,
  );
  const bodyBytes = Buffer.byteLength(input.body, "utf8");
  const requestFn =
    input.requestImpl ??
    (https.request as unknown as CrmHttpsRequestFn);

  return new Promise<{ statusCode: number }>((resolve, reject) => {
    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    };
    const finishOk = (statusCode: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ statusCode });
    };

    const req = requestFn(
      {
        protocol: "https:",
        hostname: check.url.hostname,
        port: 443,
        path: `${check.url.pathname}${check.url.search}`,
        method: "POST",
        rejectUnauthorized: true,
        servername: check.url.hostname,
        headers: {
          Host: check.url.host,
          "Content-Type": "application/json",
          "Content-Length": String(bodyBytes),
          "X-Sellera-Event-Id": input.eventId,
          "X-Sellera-Timestamp": String(input.timestampSec),
          "X-Sellera-Signature": signature,
        },
        lookup: ((
          _hostname: string,
          opts: { all?: boolean } | ((err: Error | null, addr: unknown, fam?: number) => void),
          cb?: (err: Error | null, addr: unknown, fam?: number) => void,
        ) => {
          const callback = typeof opts === "function" ? opts : cb;
          const wantAll = typeof opts === "object" && opts !== null && opts.all === true;
          if (!callback) return;
          if (wantAll) {
            callback(
              null,
              addresses.map((a) => ({ address: a.address, family: a.family })),
            );
          } else {
            callback(null, addresses[0]!.address, addresses[0]!.family);
          }
        }) as unknown as https.RequestOptions["lookup"],
      },
      (res) => {
        const statusCode = res.statusCode ?? 0;
        let received = 0;
        res.on("data", (chunk) => {
          if (Buffer.isBuffer(chunk)) {
            received += chunk.length;
          } else if (typeof chunk === "string") {
            received += Buffer.byteLength(chunk);
          }
          if (received >= CRM_WEBHOOK_MAX_RESPONSE_BYTES) {
            res.destroy();
            finishOk(statusCode);
          }
        });
        res.on("end", () => finishOk(statusCode));
        res.on("close", () => finishOk(statusCode));
        res.on("error", () => finishOk(statusCode));
      },
    );

    const timer = setTimeout(() => {
      req.destroy(new Error("CRM so'rov vaqti tugadi (timeout)"));
      finishErr(new Error("CRM so'rov vaqti tugadi (timeout)"));
    }, remainingMs);

    req.on("error", (err) => {
      finishErr(err instanceof Error ? err : new Error("CRM tarmoq xatosi"));
    });

    req.write(input.body);
    req.end();
  });
}
