import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ChevronDown } from "lucide-react";
import { StatusBadge, type BadgeTone } from "@/components/panel/StatusBadge";
import { buttonVariants } from "@/components/ui/button";
import { getTelegramTrialUrl, SIGNUP_PATH, SITE_CONFIG } from "@/config/site";
import { getMessages, t } from "@/lib/i18n";
import { isSignupEnabledCached } from "@/lib/signup/settings";
import { cn } from "cn";

const metaTitle = t("home.metaTitle");
const metaDescription = t("home.metaDescription");

export const metadata: Metadata = {
  title: metaTitle,
  description: metaDescription,
  robots: { index: true, follow: true },
  openGraph: {
    title: metaTitle,
    description: metaDescription,
    url: SITE_CONFIG.siteUrl,
    siteName: SITE_CONFIG.name,
    locale: "uz_UZ",
    type: "website",
  },
};

const H2 = "text-2xl font-bold tracking-tight text-balance text-slate-950 sm:text-4xl";
const DEMO_TONES: BadgeTone[] = ["amber", "blue", "emerald"];

/** Kabinetning sodda namunasi: haqiqiy ma'lumot emas, faqat ko'rinishi. */
function CabinetDemo() {
  const { demo } = getMessages().home;
  return (
    <figure
      aria-label={demo.label}
      className="mx-auto w-full max-w-sm rounded-3xl border border-slate-200 bg-slate-50 p-4 shadow-xl shadow-slate-900/10 sm:p-5"
    >
      <p className="text-lg font-semibold text-slate-950">{demo.title}</p>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-emerald-700 p-3.5 text-white">
          <p className="text-3xl font-semibold tabular-nums">3</p>
          <p className="mt-1 text-sm">{demo.call}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-slate-700">
          <p className="text-3xl font-semibold text-slate-950 tabular-nums">2</p>
          <p className="mt-1 text-sm">{demo.ship}</p>
        </div>
      </div>
      <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {demo.orders.map((order, i) => (
          <li key={order.name} className="flex items-center justify-between gap-3 px-3.5 py-3">
            <div className="min-w-0">
              <p className="font-semibold text-slate-950">{order.name}</p>
              <p className="truncate text-sm text-slate-600">{order.what}</p>
            </div>
            <StatusBadge label={order.step} tone={DEMO_TONES[i] ?? "neutral"} />
          </li>
        ))}
      </ul>
    </figure>
  );
}

export default async function Home() {
  const { home } = getMessages();
  const telegramUrl = getTelegramTrialUrl();
  // Ro'yxatdan o'tish yopiq paytda tugmalar Telegram'ga olib boradi, matn ham shunga mos
  const signupOpen = await isSignupEnabledCached();
  const trialLink = signupOpen
    ? { href: SIGNUP_PATH }
    : { href: telegramUrl, target: "_blank", rel: "noopener" };

  return (
    <div className="min-h-dvh overflow-x-hidden bg-white text-slate-900">
      <header className="border-b border-slate-100">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link href="/" className="text-xl font-extrabold tracking-tight text-slate-950">
            {SITE_CONFIG.name}
          </Link>
          <Link
            href="/kabinet/login"
            prefetch={false}
            className={cn(buttonVariants({ variant: "outline" }), "px-4 text-base")}
          >
            {t("home.login")}
          </Link>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-12 sm:px-6 sm:py-20 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-16">
          <div>
            <h1 className="text-4xl leading-[1.1] font-extrabold tracking-tight text-balance text-slate-950 sm:text-6xl">
              {t("home.hero.title")}
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-slate-600">
              {t("home.hero.subtitle")}
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a
                {...trialLink}
                className={cn(
                  buttonVariants({ size: "lg" }),
                  "h-13 rounded-xl bg-brand px-6 text-base font-semibold text-white hover:bg-brand-strong",
                )}
              >
                {t("home.hero.primaryCta")}
              </a>
              <Link
                href={SITE_CONFIG.sampleFunnelPath}
                className={cn(
                  buttonVariants({ variant: "ghost", size: "lg" }),
                  "h-13 rounded-xl px-6 text-base font-semibold text-slate-800",
                )}
              >
                {t("home.hero.secondaryCta")}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
            <p className="mt-4 text-sm text-slate-600">
              {t(signupOpen ? "home.hero.noteOpen" : "home.hero.noteClosed")}
            </p>
          </div>
          <CabinetDemo />
        </section>

        {/* Qanday ishlaydi */}
        <section className="bg-slate-50 py-14 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <h2 className={H2}>{t("home.how.title")}</h2>
            <ol className="mt-8 grid gap-8 sm:mt-12 lg:grid-cols-3 lg:gap-12">
              {home.how.steps.map((step, i) => (
                <li key={step.title} className="border-t-2 border-emerald-700 pt-4">
                  <p aria-hidden="true" className="text-sm font-semibold text-emerald-700">
                    {i + 1}
                  </p>
                  <h3 className="mt-1 text-xl font-semibold text-slate-950">{step.title}</h3>
                  <p className="mt-2 text-base leading-relaxed text-slate-600">{step.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Nima beradi */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <h2 className={cn(H2, "max-w-2xl")}>{t("home.features.title")}</h2>
          <dl className="mt-8 grid gap-x-16 gap-y-8 sm:mt-12 sm:grid-cols-2 sm:gap-y-12">
            {home.features.items.map((item) => (
              <div key={item.title}>
                <dt className="text-xl font-semibold text-balance text-slate-950">{item.title}</dt>
                <dd className="mt-2 text-base leading-relaxed text-slate-600">{item.text}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Kimlar uchun */}
        <section className="border-t border-slate-200 py-14 sm:py-20">
          <div className="mx-auto grid max-w-6xl gap-8 px-4 sm:px-6 lg:grid-cols-[1fr_2fr]">
            <h2 className={H2}>{t("home.audience.title")}</h2>
            <div className="grid gap-8 sm:grid-cols-2">
              {home.audience.items.map((item) => (
                <div key={item.title}>
                  <h3 className="text-xl font-semibold text-slate-950">{item.title}</h3>
                  <p className="mt-2 text-base leading-relaxed text-slate-600">{item.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Sinov davri */}
        <section className="bg-emerald-800 py-14 text-white sm:py-20">
          <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-xl">
              <h2 className="text-2xl font-bold tracking-tight text-balance sm:text-4xl">
                {t("home.trial.title")}
              </h2>
              <p className="mt-3 text-lg leading-relaxed text-emerald-50">
                {t(signupOpen ? "home.trial.textOpen" : "home.trial.textClosed")}
              </p>
            </div>
            <a
              {...trialLink}
              className={cn(
                buttonVariants({ variant: "secondary", size: "lg" }),
                "h-13 shrink-0 rounded-xl bg-white px-6 text-base font-semibold text-emerald-900 hover:bg-emerald-50",
              )}
            >
              {t(signupOpen ? "home.hero.primaryCta" : "home.trial.ctaClosed")}
            </a>
          </div>
        </section>

        {/* Savollar */}
        <section className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
          <h2 className={H2}>
            {t("home.faq.title")}
          </h2>
          <div className="mt-6 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {home.faq.items.map((item) => (
              <details key={item.question} className="group px-4 py-4 sm:px-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-base font-semibold text-slate-900 [&::-webkit-details-marker]:hidden">
                  <span>{item.question}</span>
                  <ChevronDown
                    className="size-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <p className="mt-2 text-base leading-relaxed text-slate-600">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 bg-slate-50/60 px-4 py-8 text-center text-sm text-slate-600 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-x-3 gap-y-2">
          <span>{t("home.footer.copyright")}</span>
          <span aria-hidden="true">·</span>
          <Link
            href="/oferta"
            className="underline underline-offset-2 hover:text-slate-900"
          >
            {t("common.offer")}
          </Link>
          <span aria-hidden="true">·</span>
          <Link
            href="/maxfiylik"
            className="underline underline-offset-2 hover:text-slate-900"
          >
            {t("common.privacy")}
          </Link>
          <span aria-hidden="true">·</span>
          <a
            href={telegramUrl}
            target="_blank"
            rel="noopener"
            className="underline underline-offset-2 hover:text-slate-900"
          >
            {t("home.footer.telegram")}
          </a>
        </div>
      </footer>
    </div>
  );
}
