import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  ChevronDown,
  Clock,
  Megaphone,
  MessageSquare,
  PhoneOff,
  Send,
  ShieldCheck,
  Store,
  Tag,
  Target,
  Timer,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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

const PROBLEM_ICONS = [AlertCircle, Clock, BarChart3] as const;
const BENEFIT_ICONS = [
  Timer,
  MessageSquare,
  PhoneOff,
  Target,
  Tag,
  ShieldCheck,
] as const;
const AUDIENCE_ICONS = [Store, Megaphone] as const;

export default async function Home() {
  const { home } = getMessages();
  const telegramUrl = getTelegramTrialUrl();
  // Ro'yxatdan o'tish yopiq paytda tugmalar avvalgidek Telegram'ga olib boradi
  const trialLink = (await isSignupEnabledCached())
    ? { href: SIGNUP_PATH }
    : { href: telegramUrl, target: "_blank", rel: "noopener" };

  return (
    <div className="min-h-dvh overflow-x-hidden bg-white text-slate-900">
      <header className="border-b border-slate-100 bg-white/95">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link
            href="/"
            className="text-lg font-extrabold tracking-tight text-slate-950"
          >
            {SITE_CONFIG.name}
          </Link>
          <div className="flex items-center gap-1.5">
            <Link
              href="/kabinet/login"
              prefetch={false}
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "h-9 rounded-xl px-3 text-sm font-semibold text-slate-700",
              )}
            >
              {t("home.login")}
            </Link>
            <a
              {...trialLink}
              className={cn(
                buttonVariants({ size: "sm" }),
                "h-9 rounded-xl bg-brand px-3.5 text-xs font-semibold text-white hover:bg-brand-strong",
              )}
            >
              <Send className="size-3.5" aria-hidden="true" />
              {t("home.hero.primaryCta")}
            </a>
          </div>
        </div>
      </header>

      <main>
        {/* 1) Hero */}
        <section className="border-b border-slate-100 bg-gradient-to-b from-emerald-50/70 via-white to-white px-4 py-12 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-3xl text-center">
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-950 sm:text-5xl">
              {t("home.hero.title")}
            </h1>
            <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-slate-600 sm:mt-5 sm:text-lg">
              {t("home.hero.subtitle")}
            </p>
            <div className="mt-7 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <a
                {...trialLink}
                className={cn(
                  buttonVariants({ size: "lg" }),
                  "h-12 rounded-xl bg-brand px-6 text-base font-semibold text-white shadow-sm hover:bg-brand-strong",
                )}
              >
                <Send className="size-4" aria-hidden="true" />
                {t("home.hero.primaryCta")}
              </a>
              <Link
                href={SITE_CONFIG.sampleFunnelPath}
                className={cn(
                  buttonVariants({ variant: "outline", size: "lg" }),
                  "h-12 rounded-xl border-slate-300 bg-white px-6 text-base font-semibold text-slate-800 hover:bg-slate-50",
                )}
              >
                {t("home.hero.secondaryCta")}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
            <p className="mt-3 text-xs font-medium text-slate-500 sm:text-sm">
              {t("home.hero.note")}
            </p>
          </div>
        </section>

        {/* 2) Tanish muammo? */}
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
          <h2 className="text-center text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            {t("home.problems.title")}
          </h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            {home.problems.items.map((item, idx) => {
              const Icon = PROBLEM_ICONS[idx] ?? AlertCircle;
              return (
                <Card key={item.title} className="border-slate-200">
                  <CardHeader>
                    <div className="mb-2 flex size-9 items-center justify-center rounded-lg bg-orange-50 text-urgent">
                      <Icon className="size-5" aria-hidden="true" />
                    </div>
                    <CardTitle className="text-base font-bold text-slate-950">
                      {item.title}
                    </CardTitle>
                    <CardDescription className="text-sm leading-relaxed text-slate-600">
                      {item.text}
                    </CardDescription>
                  </CardHeader>
                </Card>
              );
            })}
          </div>
        </section>

        {/* 3) Qanday ishlaydi */}
        <section className="border-y border-slate-100 bg-slate-50/70 px-4 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-5xl">
            <h2 className="text-center text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
              {t("home.howItWorks.title")}
            </h2>
            <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {home.howItWorks.steps.map((step, idx) => (
                <li
                  key={step.title}
                  className="rounded-xl border border-slate-200 bg-white p-5"
                >
                  <div className="flex size-8 items-center justify-center rounded-full bg-brand text-sm font-bold text-white">
                    {idx + 1}
                  </div>
                  <h3 className="mt-3 text-base font-bold text-slate-950">
                    {step.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    {step.text}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 4) Nima beradi */}
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
          <h2 className="text-center text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            {t("home.benefits.title")}
          </h2>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {home.benefits.items.map((item, idx) => {
              const Icon = BENEFIT_ICONS[idx] ?? ShieldCheck;
              return (
                <Card key={item.title} className="border-slate-200">
                  <CardHeader>
                    <div className="mb-2 flex size-9 items-center justify-center rounded-lg bg-emerald-50 text-brand">
                      <Icon className="size-5" aria-hidden="true" />
                    </div>
                    <CardTitle className="text-base font-bold text-slate-950">
                      {item.title}
                    </CardTitle>
                    <CardDescription className="text-sm leading-relaxed text-slate-600">
                      {item.text}
                    </CardDescription>
                  </CardHeader>
                </Card>
              );
            })}
          </div>
        </section>

        {/* 5) Kimlar uchun */}
        <section className="border-y border-slate-100 bg-slate-50/70 px-4 py-12 sm:px-6 sm:py-16">
          <div className="mx-auto max-w-4xl">
            <h2 className="text-center text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
              {t("home.audience.title")}
            </h2>
            <div className="mt-8 grid gap-4 sm:grid-cols-2">
              {home.audience.items.map((item, idx) => {
                const Icon = AUDIENCE_ICONS[idx] ?? Store;
                return (
                  <Card key={item.title} className="border-slate-200 bg-white">
                    <CardHeader>
                      <div className="mb-2 flex size-9 items-center justify-center rounded-lg bg-emerald-50 text-brand">
                        <Icon className="size-5" aria-hidden="true" />
                      </div>
                      <CardTitle className="text-base font-bold text-slate-950">
                        {item.title}
                      </CardTitle>
                      <CardDescription className="text-sm leading-relaxed text-slate-600">
                        {item.text}
                      </CardDescription>
                    </CardHeader>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        {/* 6) Sinov davri (urg'uli blok) */}
        <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6 sm:py-16">
          <div className="rounded-2xl bg-brand px-6 py-10 text-center text-white shadow-sm sm:px-10">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              {t("home.trial.title")}
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-emerald-50 sm:text-base">
              {t("home.trial.text")}
            </p>
            <div className="mt-6">
              <a
                {...trialLink}
                className={cn(
                  buttonVariants({ variant: "secondary", size: "lg" }),
                  "h-12 rounded-xl bg-white px-6 text-base font-semibold text-brand-strong hover:bg-emerald-50",
                )}
              >
                <Send className="size-4" aria-hidden="true" />
                {t("home.trial.cta")}
              </a>
            </div>
          </div>
        </section>

        {/* 7) Ko'p so'raladigan savollar */}
        <section className="mx-auto max-w-3xl px-4 pb-14 sm:px-6 sm:pb-20">
          <h2 className="text-center text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            {t("home.faq.title")}
          </h2>
          <div className="mt-6 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {home.faq.items.map((item) => (
              <details key={item.question} className="group px-4 py-4 sm:px-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-slate-900 sm:text-base [&::-webkit-details-marker]:hidden">
                  <span>{item.question}</span>
                  <ChevronDown
                    className="size-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </section>
      </main>

      {/* 8) Footer */}
      <footer className="border-t border-slate-200 bg-slate-50/60 px-4 py-8 text-center text-xs text-slate-600 sm:px-6">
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
