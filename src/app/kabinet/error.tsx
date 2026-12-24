"use client";

import Link from "next/link";
import { useSellerErrorLabels } from "@/components/seller/SellerErrorContext";

export default function KabinetError({
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const labels = useSellerErrorLabels();

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-4 text-center">
      <div className="w-full rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <h1 className="text-lg font-semibold text-slate-900">
          {labels.generic}
        </h1>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => retry()}
            className="inline-flex h-9 cursor-pointer items-center justify-center rounded-lg bg-emerald-700 px-4 text-sm font-medium text-white hover:bg-emerald-800"
          >
            {labels.retry}
          </button>
          <Link
            href="/kabinet"
            className="inline-flex h-9 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {labels.backToOverview}
          </Link>
        </div>
      </div>
    </main>
  );
}
