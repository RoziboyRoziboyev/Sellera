"use client";

import Link from "next/link";
import { t } from "@/lib/i18n";

export default function AdminError({
  error,
}: {
  error: Error & { digest?: string; statusCode?: number };
}) {
  const isForbidden =
    error.name === "AdminForbiddenError" || error.statusCode === 403;

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-4 text-center">
      <div className="w-full rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <h1 className="text-lg font-semibold text-slate-900">
          {isForbidden
            ? t("admin.errors.forbiddenTitle")
            : t("admin.errors.generic")}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {isForbidden
            ? t("admin.errors.forbidden")
            : t("admin.errors.generic")}
        </p>
        <Link
          href="/admin/login"
          className="mt-4 inline-flex h-9 items-center justify-center rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700"
        >
          {t("admin.errors.backToLogin")}
        </Link>
      </div>
    </main>
  );
}
