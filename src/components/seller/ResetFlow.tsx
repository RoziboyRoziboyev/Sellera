"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface ResetLabels {
  emailText: string;
  emailLabel: string;
  submit: string;
  submitting: string;
  botText: string;
  botButton: string;
  codeLabel: string;
  passwordLabel: string;
  finish: string;
  finishing: string;
  restart: string;
  genericError: string;
}

const LINK_KEY = "sellera_reset_link";

/** Telegram'dan qaytganda sahifa qayta yuklansa ham 2-qadam yo'qolmasin (shu varaq yopilguncha). */
function storeLink(url: string | null): void {
  try {
    if (url) window.sessionStorage.setItem(LINK_KEY, url);
    else window.sessionStorage.removeItem(LINK_KEY);
  } catch {
    // Xotira yopiq bo'lsa ham forma ishlaydi
  }
}

function readLink(): string | null {
  try {
    return window.sessionStorage.getItem(LINK_KEY);
  } catch {
    return null;
  }
}

export function ResetFlow({ labels }: { labels: ResetLabels }) {
  const router = useRouter();
  const [link, setLink] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const saved = readLink();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- brauzer xotirasi faqat shu yerda o'qiladi
    if (saved) setLink(saved);
  }, []);

  function restart() {
    storeLink(null);
    setLink(null);
    setCode("");
    setPassword("");
  }

  async function send(url: string, body: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        restart?: boolean;
        telegramUrl?: string;
        redirectTo?: string;
      };
      if (res.ok) return data;
      if (data.restart) restart();
      setError(data.error ?? labels.genericError);
    } catch {
      setError(labels.genericError);
    } finally {
      setBusy(false);
    }
    return null;
  }

  async function onStart(event: FormEvent) {
    event.preventDefault();
    const data = await send("/api/kabinet/reset", { email });
    if (!data?.telegramUrl) return;
    storeLink(data.telegramUrl);
    setLink(data.telegramUrl);
  }

  async function onFinish(event: FormEvent) {
    event.preventDefault();
    const data = await send("/api/kabinet/reset/complete", { code, password });
    if (!data) return;
    storeLink(null);
    router.replace(data.redirectTo ?? "/kabinet");
    router.refresh();
  }

  const alert = error ? (
    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {error}
    </p>
  ) : null;

  if (!link) {
    return (
      <form onSubmit={onStart} className="space-y-4">
        {alert}
        <p className="text-sm text-slate-600">{labels.emailText}</p>
        <div>
          <Label htmlFor="reset-email">{labels.emailLabel}</Label>
          <Input
            id="reset-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <Button type="submit" size="lg" className="w-full" disabled={busy}>
          {busy ? labels.submitting : labels.submit}
        </Button>
      </form>
    );
  }

  return (
    <form onSubmit={onFinish} className="space-y-4">
      {alert}
      <p className="text-sm text-slate-600">{labels.botText}</p>
      <a
        href={link}
        target="_blank"
        rel="noopener"
        className="flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 hover:bg-slate-50"
      >
        <Send aria-hidden="true" className="size-4" />
        {labels.botButton}
      </a>
      <div>
        <Label htmlFor="reset-code">{labels.codeLabel}</Label>
        <Input
          id="reset-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          className="tracking-widest tabular-nums"
        />
      </div>
      <div>
        <Label htmlFor="reset-password">{labels.passwordLabel}</Label>
        <Input
          id="reset-password"
          type="password"
          autoComplete="new-password"
          minLength={10}
          maxLength={200}
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </div>
      <Button type="submit" size="lg" className="w-full" disabled={busy}>
        {busy ? labels.finishing : labels.finish}
      </Button>
      <button
        type="button"
        onClick={() => {
          setError(null);
          restart();
        }}
        className="min-h-10 w-full text-sm font-medium text-slate-600 hover:underline"
      >
        {labels.restart}
      </button>
    </form>
  );
}
