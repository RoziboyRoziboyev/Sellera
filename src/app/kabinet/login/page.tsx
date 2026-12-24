import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SellerLoginForm } from "@/components/seller/SellerLoginForm";
import { getTelegramTrialUrl, SIGNUP_PATH } from "@/config/site";
import { isSignupEnabledCached } from "@/lib/signup/settings";
import { tSeller } from "@/lib/seller/i18n";

async function LoginContent({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  await connection();
  const q = await searchParams;
  const errParam = Array.isArray(q.error) ? q.error[0] : q.error;
  const initialError =
    errParam === "no_access" ? tSeller("seller.login.noAccess") : null;

  const trialLink = (await isSignupEnabledCached())
    ? { href: SIGNUP_PATH }
    : { href: getTelegramTrialUrl(), target: "_blank", rel: "noopener" };

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">{tSeller("seller.login.title")}</CardTitle>
          <p className="text-sm text-slate-500">
            {tSeller("seller.login.subtitle")}
          </p>
        </CardHeader>
        <CardContent>
          <SellerLoginForm
            initialError={initialError}
            labels={{
              title: tSeller("seller.login.title"),
              subtitle: tSeller("seller.login.subtitle"),
              emailLabel: tSeller("seller.login.emailLabel"),
              emailPlaceholder: tSeller("seller.login.emailPlaceholder"),
              passwordLabel: tSeller("seller.login.passwordLabel"),
              submit: tSeller("seller.login.submit"),
              submitting: tSeller("seller.login.submitting"),
              fallbackError: tSeller("seller.login.invalidCredentials"),
            }}
          />
          <p className="mt-3 text-center text-sm">
            <Link
              href="/kabinet/parolni-tiklash"
              className="inline-flex min-h-10 items-center font-medium text-emerald-700 hover:underline"
            >
              {tSeller("seller.login.forgot")}
            </Link>
          </p>
          <p className="mt-2 border-t border-slate-200 pt-4 text-center text-sm text-slate-600">
            {tSeller("seller.login.noAccount")}{" "}
            <a
              {...trialLink}
              className="font-medium text-emerald-700 hover:underline"
            >
              {tSeller("seller.login.trial")}
            </a>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

export default function KabinetLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <LoginContent searchParams={searchParams} />
    </Suspense>
  );
}
