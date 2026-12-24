"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Send } from "lucide-react";
import {
  isTurnstileClientEnabled,
  TurnstileWidget,
} from "@/components/shop/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface SignupLabels {
  title: string;
  subtitle: string;
  steps: string[];
  nameLabel: string;
  namePlaceholder: string;
  shopLabel: string;
  shopPlaceholder: string;
  emailLabel: string;
  emailPlaceholder: string;
  termsOffer: string;
  termsAnd: string;
  termsPrivacy: string;
  termsAfter: string;
  submit: string;
  submitting: string;
  telegramTitle: string;
  telegramText: string;
  telegramButton: string;
  waiting: string;
  restart: string;
  passwordTitle: string;
  passwordLabel: string;
  finish: string;
  finishing: string;
  expired: string;
  genericError: string;
}

type Step = "loading" | "form" | "telegram" | "password";

interface StatusBody {
  status?: string;
  email?: string | null;
}

const POLL_MS = 3000;
const LINK_KEY = "sellera_signup_link";

/** Sahifa qayta yuklansa ham bot havolasi yo'qolmasin (shu varaq yopilguncha). */
function rememberLink(url: string | null): void {
  try {
    if (url) window.sessionStorage.setItem(LINK_KEY, url);
    else window.sessionStorage.removeItem(LINK_KEY);
  } catch {
    // Xotira yopiq bo'lsa: "Boshidan boshlash" tugmasi bor
  }
}

function recallLink(): string | null {
  try {
    return window.sessionStorage.getItem(LINK_KEY);
  } catch {
    return null;
  }
}

const INPUT_CLASS = "h-12 rounded-xl text-base";
const BUTTON_CLASS =
  "h-12 w-full rounded-xl bg-brand text-base font-bold text-white hover:bg-brand-strong";

export function SignupFlow({ labels }: { labels: SignupLabels }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("loading");
  const [name, setName] = useState("");
  const [shopName, setShopName] = useState("");
  const [email, setEmail] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [password, setPassword] = useState("");
  const [telegramUrl, setTelegramUrl] = useState<string | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const applyStatus = useCallback(
    (body: StatusBody) => {
      if (body.email) setEmail((current) => current || body.email || "");
      if (body.status === "verified") {
        setStep("password");
      } else if (body.status === "completed") {
        router.replace("/kabinet/login");
      } else if (body.status === "expired") {
        setStep("form");
        setError(labels.expired);
      } else if (body.status === "pending") {
        setTelegramUrl((current) => current ?? recallLink());
        setStep("telegram");
      } else if (body.status === "none") {
        setStep("form");
      }
    },
    [labels.expired, router],
  );

  // Telefonda Telegram'dan qaytganda sahifa qayta yuklanishi mumkin: holat cookie orqali tiklanadi.
  useEffect(() => {
    if (step !== "loading" && step !== "telegram") return;
    let stopped = false;
    const check = async () => {
      try {
        const res = await fetch("/api/kabinet/signup/status", { cache: "no-store" });
        const body = (await res.json()) as StatusBody;
        if (stopped) return;
        if (res.ok) applyStatus(body);
        else if (step === "loading") setStep("form");
      } catch {
        if (!stopped && step === "loading") setStep("form");
      }
    };
    void check();
    if (step === "loading") {
      return () => {
        stopped = true;
      };
    }
    const timer = window.setInterval(() => void check(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [step, applyStatus]);

  async function post(url: string, body: unknown) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      telegramUrl?: string;
      redirectTo?: string;
    };
    return { ok: res.ok, status: res.status, data };
  }

  async function onStart(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { ok, data } = await post("/api/kabinet/signup", {
        name,
        shopName,
        email,
        accepted,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      if (!ok || !data.telegramUrl) {
        setError(data.error ?? labels.genericError);
        setTurnstileToken(null);
        setTurnstileReset((k) => k + 1);
        return;
      }
      rememberLink(data.telegramUrl);
      setTelegramUrl(data.telegramUrl);
      setStep("telegram");
    } catch {
      setError(labels.genericError);
    } finally {
      setBusy(false);
    }
  }

  async function onFinish(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { ok, status, data } = await post("/api/kabinet/signup/complete", {
        password,
        email,
      });
      if (!ok) {
        setError(data.error ?? labels.genericError);
        if (status === 410) setStep("form");
        setBusy(false);
        return;
      }
      window.location.assign(data.redirectTo ?? "/kabinet");
    } catch {
      setError(labels.genericError);
      setBusy(false);
    }
  }

  const activeIndex = step === "telegram" ? 1 : step === "password" ? 2 : 0;

  return (
    <div className="space-y-5" data-step={step}>
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-950">
          {labels.title}
        </h1>
        <p className="mt-1 text-sm text-slate-600">{labels.subtitle}</p>
      </div>

      <ol className="flex gap-2">
        {labels.steps.map((label, i) => (
          <li
            key={label}
            aria-current={i === activeIndex ? "step" : undefined}
            className={`flex-1 border-t-4 pt-1.5 text-xs font-medium ${
              i <= activeIndex
                ? "border-brand text-slate-900"
                : "border-slate-200 text-slate-500"
            }`}
          >
            {label}
          </li>
        ))}
      </ol>

      {error ? (
        <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </p>
      ) : null}

      {step === "form" || step === "loading" ? (
        <form onSubmit={onStart} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="signup-name">{labels.nameLabel}</Label>
            <Input
              id="signup-name"
              autoComplete="name"
              required
              minLength={2}
              maxLength={80}
              placeholder={labels.namePlaceholder}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="signup-shop">{labels.shopLabel}</Label>
            <Input
              id="signup-shop"
              autoComplete="organization"
              required
              minLength={2}
              maxLength={80}
              placeholder={labels.shopPlaceholder}
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="signup-email">{labels.emailLabel}</Label>
            <Input
              id="signup-email"
              type="email"
              autoComplete="email"
              required
              maxLength={254}
              placeholder={labels.emailPlaceholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <label className="flex items-start gap-2.5 text-sm text-slate-700">
            <input
              type="checkbox"
              required
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-emerald-700"
            />
            <span>
              <a href="/oferta" target="_blank" className="font-medium underline">
                {labels.termsOffer}
              </a>{" "}
              {labels.termsAnd}{" "}
              <a href="/maxfiylik" target="_blank" className="font-medium underline">
                {labels.termsPrivacy}
              </a>{" "}
              {labels.termsAfter}
            </span>
          </label>
          <TurnstileWidget
            onToken={setTurnstileToken}
            resetKey={turnstileReset}
            shouldLoad
          />
          <Button
            type="submit"
            disabled={
              busy ||
              step === "loading" ||
              (isTurnstileClientEnabled() && !turnstileToken)
            }
            className={BUTTON_CLASS}
          >
            {busy ? labels.submitting : labels.submit}
          </Button>
        </form>
      ) : null}

      {step === "telegram" ? (
        <div className="space-y-4">
          <div>
            <h2 className="text-lg font-bold text-slate-950">{labels.telegramTitle}</h2>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {labels.telegramText}
            </p>
          </div>
          {telegramUrl ? (
            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener"
              className="flex h-12 items-center justify-center gap-2 rounded-xl bg-brand px-5 text-base font-bold text-white hover:bg-brand-strong"
            >
              <Send className="size-4" aria-hidden="true" />
              {labels.telegramButton}
            </a>
          ) : null}
          <p
            role="status"
            className="flex items-center justify-center gap-2 text-sm text-slate-600"
          >
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {labels.waiting}
          </p>
          <button
            type="button"
            onClick={() => {
              rememberLink(null);
              setTelegramUrl(null);
              setTurnstileToken(null);
              setStep("form");
            }}
            className="mx-auto block min-h-11 text-sm font-medium text-slate-600 underline"
          >
            {labels.restart}
          </button>
        </div>
      ) : null}

      {step === "password" ? (
        <form onSubmit={onFinish} className="space-y-4">
          <h2 className="flex items-start gap-2 text-lg font-bold text-slate-950">
            <Check className="mt-1 size-5 shrink-0 text-brand" aria-hidden="true" />
            {labels.passwordTitle}
          </h2>
          <div className="space-y-1.5">
            <Label htmlFor="signup-email-final">{labels.emailLabel}</Label>
            <Input
              id="signup-email-final"
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="signup-password">{labels.passwordLabel}</Label>
            <Input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={10}
              maxLength={200}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
          <Button type="submit" disabled={busy} className={BUTTON_CLASS}>
            {busy ? labels.finishing : labels.finish}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
