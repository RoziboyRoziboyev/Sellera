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
import { t } from "@/lib/i18n";

export function AdminLoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const body = (await res.json().catch(() => null)) as {
        error?: string;
        ok?: boolean;
      } | null;

      if (!res.ok) {
        setError(body?.error ?? t("admin.login.invalidCredentials"));
        setSubmitting(false);
        return;
      }

      router.replace("/admin");
      router.refresh();
    } catch {
      setError(t("admin.errors.generic"));
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-sm bg-white shadow-xs">
      <CardHeader>
        <CardTitle>
          <h1 className="text-lg font-semibold text-slate-900">
            {t("admin.login.title")}
          </h1>
        </CardTitle>
        <CardDescription>{t("admin.login.subtitle")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="admin-email">{t("admin.login.emailLabel")}</Label>
            <Input
              id="admin-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder={t("admin.login.emailPlaceholder")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="admin-password">
              {t("admin.login.passwordLabel")}
            </Label>
            <Input
              id="admin-password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              placeholder={t("admin.login.passwordPlaceholder")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
            disabled={submitting}
            className="h-9 w-full bg-emerald-600 text-white hover:bg-emerald-700"
          >
            {submitting ? t("admin.login.submitting") : t("admin.login.submit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
