import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { SignupFlow } from "@/components/seller/SignupFlow";
import { Card, CardContent } from "@/components/ui/card";
import { getTelegramTrialUrl, SITE_CONFIG } from "@/config/site";
import { tSeller } from "@/lib/seller/i18n";
import { E2E_SIGNUP_COOKIE, readSignupEnabled } from "@/lib/signup/settings";

export const metadata: Metadata = {
  title: tSeller("seller.signup.metaTitle"),
  robots: { index: true, follow: true },
};

async function SignupContent() {
  await connection();
  const enabled = await readSignupEnabled(
    (await cookies()).get(E2E_SIGNUP_COOKIE)?.value,
  ).catch(() => false);

  if (!enabled) {
    return (
      <div className="space-y-4 text-center">
        <h1 className="text-xl font-extrabold tracking-tight text-slate-950">
          {tSeller("seller.signup.closedTitle")}
        </h1>
        <p className="text-sm leading-relaxed text-slate-600">
          {tSeller("seller.signup.closedText")}
        </p>
        <a
          href={getTelegramTrialUrl()}
          target="_blank"
          rel="noopener"
          className="flex h-12 items-center justify-center rounded-xl bg-brand px-5 text-base font-semibold text-white hover:bg-brand-strong"
        >
          {tSeller("seller.signup.closedButton")}
        </a>
      </div>
    );
  }

  return (
    <SignupFlow
      labels={{
        title: tSeller("seller.signup.title"),
        subtitle: tSeller("seller.signup.subtitle"),
        steps: [
          tSeller("seller.signup.stepForm"),
          tSeller("seller.signup.stepTelegram"),
          tSeller("seller.signup.stepPassword"),
        ],
        nameLabel: tSeller("seller.signup.nameLabel"),
        namePlaceholder: tSeller("seller.signup.namePlaceholder"),
        shopLabel: tSeller("seller.signup.shopLabel"),
        shopPlaceholder: tSeller("seller.signup.shopPlaceholder"),
        emailLabel: tSeller("seller.signup.emailLabel"),
        emailPlaceholder: tSeller("seller.signup.emailPlaceholder"),
        termsOffer: tSeller("seller.signup.termsOffer"),
        termsAnd: tSeller("seller.signup.termsAnd"),
        termsPrivacy: tSeller("seller.signup.termsPrivacy"),
        termsAfter: tSeller("seller.signup.termsAfter"),
        submit: tSeller("seller.signup.submit"),
        submitting: tSeller("seller.signup.submitting"),
        telegramTitle: tSeller("seller.signup.telegramTitle"),
        telegramText: tSeller("seller.signup.telegramText"),
        telegramButton: tSeller("seller.signup.telegramButton"),
        waiting: tSeller("seller.signup.waiting"),
        restart: tSeller("seller.signup.restart"),
        passwordTitle: tSeller("seller.signup.passwordTitle"),
        passwordLabel: tSeller("seller.signup.passwordLabel"),
        finish: tSeller("seller.signup.finish"),
        finishing: tSeller("seller.signup.finishing"),
        expired: tSeller("seller.signup.expired"),
        genericError: tSeller("seller.signup.errors.generic"),
      }}
    />
  );
}

export default function SignupPage() {
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="mx-auto flex max-w-md items-center justify-between px-4 py-4">
        <Link href="/" className="text-lg font-extrabold tracking-tight text-slate-950">
          {SITE_CONFIG.name}
        </Link>
        <Link
          href="/kabinet/login"
          prefetch={false}
          className="text-sm font-semibold text-slate-700 hover:underline"
        >
          {tSeller("seller.signup.login")}
        </Link>
      </header>
      <main className="mx-auto max-w-md px-4 pb-12">
        <Card>
          <CardContent className="py-2">
            <Suspense fallback={<div className="h-96" />}>
              <SignupContent />
            </Suspense>
          </CardContent>
        </Card>
        <p className="mt-4 text-center text-sm text-slate-600">
          {tSeller("seller.signup.haveAccount")}{" "}
          <Link
            href="/kabinet/login"
            prefetch={false}
            className="font-medium text-emerald-700 hover:underline"
          >
            {tSeller("seller.signup.login")}
          </Link>
        </p>
      </main>
    </div>
  );
}
