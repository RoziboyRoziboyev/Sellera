"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Lock, Phone as PhoneIcon, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  isTurnstileClientEnabled,
  TurnstileWidget,
} from "@/components/shop/TurnstileWidget";
import type { LandingOffer } from "@/lib/funnel/queries";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useResetOnReturn } from "@/hooks/use-reset-on-return";
import { t } from "@/lib/i18n";
import {
  buildPixelMonetaryParams,
  type MetaPixelCurrency,
} from "@/lib/integrations/meta-currency";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { formatInput, normalize as normalizePhone } from "@/lib/phone";
import { readOrderAttribution } from "@/lib/tracking/attribution";
import { createTokenWaiter } from "@/lib/turnstile-wait";

// Token kelmasa ham lid yuboriladi (server qattiqroq chegara bilan qabul qiladi).
const TURNSTILE_WAIT_TIMEOUT_MS = 6_000;

interface LeadFormProps {
  funnelId: string;
  slug: string;
  selectedOffer: LandingOffer | null;
  fallbackPriceTiyin: string;
  ctaText: string;
  privacyUrl: string;
  metaCurrency: MetaPixelCurrency;
  shouldLoadTurnstile?: boolean;
  onRequestTurnstile?: () => void;
  turnstileSiteKey?: string;
}

function createIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

type FbqWindow = Window & {
  fbq?: (
    cmd: string,
    event: string,
    params: Record<string, unknown>,
    options?: { eventID?: string },
  ) => void;
};

export function LeadForm({
  funnelId,
  slug,
  selectedOffer,
  fallbackPriceTiyin,
  ctaText,
  privacyUrl,
  metaCurrency,
  shouldLoadTurnstile = true,
  onRequestTurnstile,
  turnstileSiteKey,
}: LeadFormProps) {
  const router = useRouter();
  const isHydrated = useIsHydrated();
  const [name, setName] = useState("");
  const [phoneValue, setPhoneValue] = useState("+998 ");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<"name" | "phone" | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isWaitingTurnstile, setIsWaitingTurnstile] = useState(false);
  const submittingRef = useRef(false);
  const attempt = useRef<{ phone: string; funnel: string; key: string } | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const turnstileTokenRef = useRef<string | null>(null);
  const tokenWaiterRef = useRef(createTokenWaiter());
  const turnstileUnavailableRef = useRef(false);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  // Sekin internetda skript ulanguncha yozilgan ism va raqam React holatiga tushmaydi: maydondan olamiz
  const nameInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const typedName = nameInputRef.current?.value;
    const typedPhone = phoneInputRef.current?.value;
    if (typedName) setName((current) => current || typedName);
    if (typedPhone) setPhoneValue((current) => formatInput(typedPhone, current));
  }, []);

  const failField = (field: "name" | "phone", text: string) => {
    setErrorMessage(text);
    setErrorField(field);
    (field === "name" ? nameInputRef : phoneInputRef).current?.focus();
  };

  const displayPrice = formatMoney(
    parseDbTiyin(selectedOffer?.priceTiyin ?? fallbackPriceTiyin),
  );

  const handlePhoneChange = (raw: string) => {
    setPhoneValue(formatInput(raw, phoneValue));
    if (errorMessage) setErrorMessage(null);
  };

  const handleTurnstileToken = useCallback((token: string | null) => {
    turnstileTokenRef.current = token;
    setTurnstileToken(token);
    if (token) {
      turnstileUnavailableRef.current = false;
      setErrorMessage(null);
      tokenWaiterRef.current.resolve(token);
    }
  }, []);

  const handleTurnstileUnavailable = useCallback(() => {
    turnstileUnavailableRef.current = true;
    tokenWaiterRef.current.cancel();
  }, []);

  useEffect(() => {
    const waiter = tokenWaiterRef.current;
    return () => {
      waiter.cancel();
    };
  }, []);

  // Lid yuborilgach "orqaga" qaytilsa: tugma ochiladi va keyingi yuborish yangi urinish hisoblanadi
  // (eski kalit bilan tuzatilgan raqam eski buyurtmaga tushib, yo'qolardi).
  const navigatedRef = useRef(false);
  useResetOnReturn(() => {
    if (!navigatedRef.current) return;
    navigatedRef.current = false;
    submittingRef.current = false;
    turnstileTokenRef.current = null;
    setTurnstileToken(null);
    attempt.current = null;
    setIsWaitingTurnstile(false);
    setIsSubmitting(false);
  });

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current) return;
    setErrorMessage(null);
    setErrorField(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      failField("name", t("landing.nameError"));
      return;
    }

    const phoneResult = normalizePhone(phoneValue);
    if (!phoneResult.ok) {
      const errorKey =
        phoneResult.error === "empty"
          ? "errors.phone.empty"
          : phoneResult.error === "prefix"
            ? "errors.phone.prefix"
            : "errors.phone.format";
      failField("phone", t(errorKey));
      return;
    }

    if (!selectedOffer) {
      setErrorMessage(t("errors.invalidOffer"));
      return;
    }

    submittingRef.current = true;
    let navigated = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      let activeToken = turnstileTokenRef.current ?? turnstileToken;
      if (
        isTurnstileClientEnabled(turnstileSiteKey) &&
        !activeToken &&
        !turnstileUnavailableRef.current
      ) {
        onRequestTurnstile?.();
        setIsWaitingTurnstile(true);
        activeToken = await tokenWaiterRef.current.wait(
          TURNSTILE_WAIT_TIMEOUT_MS,
        );
        setIsWaitingTurnstile(false);
      }

      setIsSubmitting(true);
      const stored = readOrderAttribution();
      // Javob uzilsa ayni arizaga eski kalit, tuzatilgan raqamga yangi kalit.
      if (attempt.current?.phone !== phoneResult.phone || attempt.current.funnel !== funnelId) {
        attempt.current = { phone: phoneResult.phone, funnel: funnelId, key: createIdempotencyKey() };
      }
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), 20000);
      const response = await fetch("/api/v1/orders", {
        signal: controller.signal,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          funnelId,
          idempotencyKey: attempt.current.key,
          offerId: selectedOffer.id,
          name: trimmedName,
          phone: phoneResult.phone,
          utm: stored?.utm ?? {},
          fb: stored?.fb ?? {},
          landingUrl:
            stored?.landingUrl ??
            (typeof window !== "undefined" ? window.location.href : undefined),
          ...(activeToken ? { turnstileToken: activeToken } : {}),
        }),
      });

      const body = (await response.json().catch(() => null)) as
        | {
            ok: true;
            data: { orderToken: string; orderNumber: number; eventId: string };
          }
        | { ok: false; error?: { code?: string; message?: string } }
        | null;

      if (!response.ok || !body || !body.ok) {
        setErrorMessage(
          body && !body.ok && body.error?.message
            ? body.error.message
            : t("landing.orderError"),
        );
        if (body && !body.ok && body.error?.code === "INVALID_PHONE") setErrorField("phone");
        // Turnstile tokeni bir martalik: xatoda vidjetni yangilaymiz, idempotencyKey saqlanadi.
        turnstileTokenRef.current = null;
        setTurnstileToken(null);
        setTurnstileResetKey((k) => k + 1);
        return;
      }

      if (typeof window !== "undefined") {
        try {
          const monetaryParams = buildPixelMonetaryParams(
            parseDbTiyin(selectedOffer.priceTiyin ?? fallbackPriceTiyin),
            metaCurrency,
          );
          (window as FbqWindow).fbq?.(
            "track",
            "Lead",
            monetaryParams,
            { eventID: body.data.eventId },
          );
        } catch {
          // Lid saqlandi. Pixel xatosi xaridorni checkoutdan to'smasin.
        }
      }

      const target = `/shop/${encodeURIComponent(slug)}/checkout?t=${encodeURIComponent(body.data.orderToken)}`;
      router.push(target);
      navigated = true;
      navigatedRef.current = true;
    } catch {
      setErrorMessage(t("landing.orderError"));
      turnstileTokenRef.current = null;
      setTurnstileToken(null);
      setTurnstileResetKey((k) => k + 1);
    } finally {
      clearTimeout(timer);
      // Muvaffaqiyatda navigatsiya tugaguncha tugma qulflangan holda qoladi.
      if (!navigated) {
        submittingRef.current = false;
        setIsWaitingTurnstile(false);
        setIsSubmitting(false);
      }
    }
  };

  return (
    <section
      id="order-form"
      data-hydrated={isHydrated ? "true" : "false"}
      aria-labelledby="order-form-heading"
      onFocusCapture={onRequestTurnstile}
      onPointerDownCapture={onRequestTurnstile}
    >
      <Card className="rounded-2xl border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 space-y-1">
          <h2
            id="order-form-heading"
            className="text-lg font-extrabold tracking-tight text-slate-950"
          >
            {t("landing.orderFormTitle")}
          </h2>
          <p className="text-sm text-slate-600">
            {t("landing.orderFormSubtitle")}
          </p>
        </div>

        <div className="mb-4 flex items-center justify-between rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm">
          <span className="font-medium text-slate-700">
            {selectedOffer?.title ?? t("landing.quantityUnit", { count: 1 })}
          </span>
          <span className="font-extrabold text-slate-950 tabular-nums">
            {displayPrice}
          </span>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
          <div className="space-y-1.5">
            <Label
              htmlFor="customer-name"
              className="text-sm font-semibold text-slate-700"
            >
              {t("landing.nameLabel")}
            </Label>
            <div className="relative">
              <User
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <Input
                ref={nameInputRef}
                id="customer-name"
                name="name"
                type="text"
                autoComplete="name"
                required
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder={t("landing.namePlaceholder")}
                aria-invalid={errorField === "name" && Boolean(errorMessage)}
                aria-describedby={errorField === "name" && errorMessage ? "customer-name-error" : undefined}
                className="h-12 rounded-xl pl-9 text-base"
              />
            </div>
            {errorMessage && errorField === "name" && (
              <p id="customer-name-error" role="alert" className="text-sm font-medium text-rose-700">
                {errorMessage}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="customer-phone"
              className="text-sm font-semibold text-slate-700"
            >
              {t("landing.phoneLabel")}
            </Label>
            <div className="relative">
              <PhoneIcon
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <Input
                ref={phoneInputRef}
                id="customer-phone"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                value={phoneValue}
                onChange={(e) => handlePhoneChange(e.target.value)}
                placeholder={t("landing.phonePlaceholder")}
                aria-invalid={errorField === "phone" && Boolean(errorMessage)}
                aria-describedby={errorField === "phone" && errorMessage ? "customer-phone-error" : undefined}
                className="h-12 rounded-xl pl-9 text-base tabular-nums"
              />
            </div>
            {errorMessage && errorField === "phone" && (
              <p id="customer-phone-error" role="alert" className="text-sm font-medium text-rose-700">
                {errorMessage}
              </p>
            )}
          </div>

          <TurnstileWidget
            onToken={handleTurnstileToken}
            onUnavailable={handleTurnstileUnavailable}
            resetKey={turnstileResetKey}
            shouldLoad={shouldLoadTurnstile}
            siteKey={turnstileSiteKey}
          />

          {errorMessage && errorField === null && (
            <p
              role="alert"
              className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-medium text-rose-700"
            >
              {errorMessage}
            </p>
          )}

          <Button
            type="submit"
            // Skript ulanguncha bosilsa brauzer formani o'zi yuboradi: lid yo'qoladi, telefon manzil qatoriga tushadi
            disabled={!isHydrated || isSubmitting || isWaitingTurnstile}
            className="h-13 w-full rounded-xl bg-brand text-base font-bold text-white shadow-sm hover:bg-brand-strong"
          >
            {isWaitingTurnstile
              ? t("landing.verifyingTurnstile")
              : isSubmitting
                ? t("landing.submitting")
                : ctaText}
          </Button>

          <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
            <Lock className="mt-0.5 size-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            <span>
              {t("landing.formConsent")}{" "}
              <Link
                href={privacyUrl}
                className="underline underline-offset-2 hover:text-slate-700"
              >
                {t("common.privacy")}
              </Link>
            </span>
          </p>
        </form>
      </Card>
    </section>
  );
}
