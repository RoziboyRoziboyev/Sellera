"use client";

import Link from "next/link";
import { useAdminErrorLabels } from "@/components/admin/AdminErrorContext";

export default function AdminError({
  error,
}: {
  error: Error & { digest?: string; statusCode?: number };
}) {
  const labels = useAdminErrorLabels();
  const isForbidden =
    error.name === "AdminForbiddenError" || error.statusCode === 403;

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-4 text-center">
      <div className="w-full rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <h1 className="text-lg font-semibold text-slate-900">
          {isForbidden ? labels.forbiddenTitle : labels.generic}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {isForbidden ? labels.forbidden : labels.generic}
        </p>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {isForbidden ? (
            <Link
              href="/kabinet"
              className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {labels.goToKabinet}
            </Link>
          ) : null}
          <Link
            href="/admin/login"
            className="inline-flex h-9 items-center justify-center rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700"
          >
            {labels.backToLogin}
          </Link>
        </div>
      </div>
    </main>
  );
}
