"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useIsHydrated } from "@/hooks/use-is-hydrated";

export interface AdminLoginLabels {
  title: string;
  subtitle: string;
  emailLabel: string;
  emailPlaceholder: string;
  passwordLabel: string;
  passwordPlaceholder: string;
  submit: string;
  submitting: string;
  invalidCredentials: string;
  genericError: string;
}

export function AdminLoginForm({ labels }: { labels: AdminLoginLabels }) {
  const router = useRouter();
  const isHydrated = useIsHydrated();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    // Skript ulanguncha yozilgan yoki brauzer to'ldirgan qiymat ham olinadi
    const fields = new FormData(event.currentTarget);
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: fields.get("email"),
          password: fields.get("password"),
        }),
      });

      const body = (await res.json().catch(() => null)) as {
        error?: string;
        ok?: boolean;
      } | null;

      if (!res.ok) {
        setError(body?.error ?? labels.invalidCredentials);
        setSubmitting(false);
        return;
      }

      router.replace("/admin");
      router.refresh();
    } catch {
      setError(labels.genericError);
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-sm bg-white shadow-xs">
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg font-semibold text-slate-900">
            {labels.title}
          </h1>
        </CardTitle>
        <CardDescription>{labels.subtitle}</CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="admin-email">{labels.emailLabel}</Label>
            <Input
              id="admin-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder={labels.emailPlaceholder}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="admin-password">{labels.passwordLabel}</Label>
            <Input
              id="admin-password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              placeholder={labels.passwordPlaceholder}
            />
          </div>

          {error ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700"
            >
              {error}
            </p>
          ) : null}

          <Button
            type="submit"
            disabled={!isHydrated || submitting}
            className="h-9 w-full bg-emerald-700 text-white hover:bg-emerald-800"
          >
            {submitting ? labels.submitting : labels.submit}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
