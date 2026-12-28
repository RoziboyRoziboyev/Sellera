"use client";

import { t } from "@/lib/i18n";

export default function ShopError() {
  return (
    <main className="mx-auto flex min-h-screen max-w-[430px] flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-bold text-slate-900">{t("errors.loadTitle")}</h1>
      <p className="mt-2 text-sm text-slate-600">{t("errors.loadText")}</p>
      <button
        type="button"
        // To'liq qayta yuklash: xato bilan kelgan sahifa brauzer xotirasida qolmasin
        onClick={() => window.location.reload()}
        className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl bg-brand px-5 text-base font-bold text-white hover:bg-brand-strong"
      >
        {t("errors.loadRetry")}
      </button>
    </main>
  );
}
