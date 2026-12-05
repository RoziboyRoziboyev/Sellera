import { t } from "@/lib/i18n";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 px-6">
      <h1 className="text-3xl font-extrabold tracking-tight">{t("home.title")}</h1>
      <p className="text-lg text-slate-600">{t("home.subtitle")}</p>
    </main>
  );
}
