import { t } from "@/lib/i18n";

export default function ShopNotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-[430px] flex-col items-center justify-center px-6 text-center">
      <p className="text-5xl font-extrabold tracking-tight text-slate-300">
        404
      </p>
      <h1 className="mt-3 text-xl font-bold text-slate-900">
        {t("errors.notFound")}
      </h1>
      <p className="mt-2 text-sm text-slate-600">
        {t("common.notFoundDescription")}
      </p>
    </main>
  );
}
