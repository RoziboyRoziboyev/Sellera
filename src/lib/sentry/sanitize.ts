/**
 * Sentry uchun PII (shaxsiy ma'lumot) va maxfiy kalitlarni tozalash moduli.
 * `SENTRY_DSN` bo'lmasa hech narsa yuborilmaydi.
 */

const PHONE_REGEX = /\+?998(?:[\s\-()]*\d){9}/g;
const BEARER_REGEX = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const TELEGRAM_BOT_TOKEN_REGEX = /bot\d+:[A-Za-z0-9_-]+/g;
const OSON_POCHTA_KEY_REGEX = /\bop_(?:live|test|intg)_[A-Za-z0-9_-]+/g;
const QUERY_SECRET_REGEX =
  /([?&](?:access_token|api_key|token|secret|key)=)[^&\s#]+/gi;

const SENSITIVE_KEY_PATTERN =
  /^(phone|customer_?phone|test_?phone|customer_?name|name|full_?name|first_?name|last_?name|token|public_?token|api_?key|access_?token|secret|webhook_?secret|function_?secret|heard_?address|heard_?note|transcript|callback_?text|address|password|authorization|cookie|set-cookie|x-telegram-bot-api-secret-token|x-oson-signature|consumer_?key|consumer_?secret|cron_?secret|turnstile_?secret_?key)$/i;

const SENSITIVE_HEADER_KEYS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-telegram-bot-api-secret-token",
  "x-oson-signature",
  "x-api-key",
]);

export function sanitizeSentryString(input: string): string {
  return input
    .replace(TELEGRAM_BOT_TOKEN_REGEX, "bot[REDACTED]")
    .replace(OSON_POCHTA_KEY_REGEX, "op_[REDACTED]")
    .replace(QUERY_SECRET_REGEX, "$1[REDACTED]")
    .replace(BEARER_REGEX, "Bearer [REDACTED]")
    .replace(PHONE_REGEX, "[REDACTED_PHONE]");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function sanitizeSentryValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[Truncated]";
  if (typeof value === "string") {
    return sanitizeSentryString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSentryValue(item, depth + 1));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = sanitizeSentryValue(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function sanitizeHeaders(headers: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(headers)) {
    if (SENSITIVE_HEADER_KEYS.has(key.toLowerCase()) || SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = sanitizeSentryValue(val, 1);
    }
  }
  return out;
}

/**
 * Sentry `beforeSend` hook'i uchun event tozalovchi.
 * Telefon raqamlari, ism maydonlari, tokenlar, Authorization va cookie'larni olib tashlaydi.
 */
export function sanitizeSentryEvent<T extends Record<string, unknown>>(event: T): T {
  const cleaned: Record<string, unknown> = { ...event };

  // Shaxsiy foydalanuvchi ma'lumotlarini butunlay olib tashlash
  if ("user" in cleaned) {
    delete cleaned.user;
  }

  if (typeof cleaned.message === "string") {
    cleaned.message = sanitizeSentryString(cleaned.message);
  }

  if (isPlainObject(cleaned.request)) {
    const req: Record<string, unknown> = { ...cleaned.request };
    if ("cookies" in req) {
      delete req.cookies;
    }
    if (isPlainObject(req.headers)) {
      req.headers = sanitizeHeaders(req.headers);
    }
    if ("data" in req) {
      req.data = sanitizeSentryValue(req.data, 1);
    }
    if (typeof req.url === "string") {
      req.url = sanitizeSentryString(req.url);
    }
    if (typeof req.query_string === "string") {
      req.query_string = sanitizeSentryString(req.query_string);
    } else if (isPlainObject(req.query_string)) {
      req.query_string = sanitizeSentryValue(req.query_string, 1);
    }
    cleaned.request = req;
  }

  if (isPlainObject(cleaned.extra)) {
    cleaned.extra = sanitizeSentryValue(cleaned.extra, 0);
  }

  if (isPlainObject(cleaned.contexts)) {
    cleaned.contexts = sanitizeSentryValue(cleaned.contexts, 0);
  }

  if (isPlainObject(cleaned.tags)) {
    cleaned.tags = sanitizeSentryValue(cleaned.tags, 0);
  }

  if (Array.isArray(cleaned.breadcrumbs)) {
    cleaned.breadcrumbs = cleaned.breadcrumbs.map((crumb) => {
      if (!isPlainObject(crumb)) return crumb;
      const next = { ...crumb };
      if (typeof next.message === "string") {
        next.message = sanitizeSentryString(next.message);
      }
      if (isPlainObject(next.data)) {
        next.data = sanitizeSentryValue(next.data, 0);
      }
      return next;
    });
  }

  if (isPlainObject(cleaned.exception) && Array.isArray(cleaned.exception.values)) {
    cleaned.exception = {
      ...cleaned.exception,
      values: cleaned.exception.values.map((ex) => {
        if (!isPlainObject(ex)) return ex;
        const nextEx: Record<string, unknown> = {
          ...ex,
          ...(typeof ex.value === "string"
            ? { value: sanitizeSentryString(ex.value) }
            : {}),
        };
        if (
          isPlainObject(nextEx.stacktrace) &&
          Array.isArray(nextEx.stacktrace.frames)
        ) {
          nextEx.stacktrace = {
            ...nextEx.stacktrace,
            frames: nextEx.stacktrace.frames.map((frame) => {
              if (!isPlainObject(frame)) return frame;
              const nextFrame = { ...frame };
              delete nextFrame.vars;
              return nextFrame;
            }),
          };
        }
        return nextEx;
      }),
    };
  }

  if (Array.isArray(cleaned.spans)) {
    cleaned.spans = cleaned.spans.map((span) => {
      if (!isPlainObject(span)) return span;
      const nextSpan: Record<string, unknown> = { ...span };
      if (typeof nextSpan.description === "string") {
        nextSpan.description = sanitizeSentryString(nextSpan.description);
      }
      if ("data" in nextSpan) {
        nextSpan.data = sanitizeSentryValue(nextSpan.data, 0);
      }
      return nextSpan;
    });
  }

  return cleaned as T;
}

export function getSentryEnvironment(): string {
  return (
    process.env.SENTRY_ENVIRONMENT?.trim() ||
    process.env.VERCEL_ENV?.trim() ||
    process.env.NODE_ENV ||
    "production"
  );
}
