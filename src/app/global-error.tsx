"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
      const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN.trim();
      if (dsn) {
        void import("@sentry/nextjs").then((Sentry) => {
          Sentry.captureException(error);
        });
      }
    }
  }, [error]);

  return (
    <html lang="uz">
      <body className="flex min-h-dvh items-center justify-center bg-white px-4 text-center text-slate-900">
        <div className="max-w-sm space-y-4">
          <h1 className="text-xl font-semibold">Xatolik yuz berdi</h1>
          <p className="text-sm text-slate-600">
            Sahifani yuklashda kutilmagan muammo chiqdi. Qayta urinib ko&apos;ring.
          </p>
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Qayta urinish
          </button>
        </div>
      </body>
    </html>
  );
}
