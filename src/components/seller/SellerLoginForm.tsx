"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIsHydrated } from "@/hooks/use-is-hydrated";

export interface SellerLoginLabels {
  title: string;
  subtitle: string;
  emailLabel: string;
  emailPlaceholder: string;
  passwordLabel: string;
  submit: string;
  submitting: string;
  fallbackError: string;
}

export function SellerLoginForm({
  labels,
  initialError,
}: {
  labels: SellerLoginLabels;
  initialError?: string | null;
}) {
  const router = useRouter();
  const isHydrated = useIsHydrated();
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Skript ulanguncha yozilgan yoki brauzer to'ldirgan qiymat ham olinadi
    const fields = new FormData(e.currentTarget);
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/kabinet/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: fields.get("email"),
          password: fields.get("password"),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        redirectTo?: string;
      };
      if (!res.ok) {
        setError(data.error ?? labels.fallbackError);
        return;
      }
      router.replace(data.redirectTo || "/kabinet");
      router.refresh();
    } catch {
      setError(labels.fallbackError);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form method="post" onSubmit={onSubmit} className="space-y-4">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="seller-email">{labels.emailLabel}</Label>
        <Input
          id="seller-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder={labels.emailPlaceholder}
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="seller-password">{labels.passwordLabel}</Label>
        <Input
          id="seller-password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>

      <Button type="submit" className="w-full" disabled={!isHydrated || submitting}>
        {submitting ? labels.submitting : labels.submit}
      </Button>
    </form>
  );
}
