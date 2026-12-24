import Link from "next/link";
import { ResetFlow } from "@/components/seller/ResetFlow";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTelegramContactUrl } from "@/config/site";
import { tSeller } from "@/lib/seller/i18n";

export default function KabinetResetPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">
            <h1>{tSeller("seller.reset.title")}</h1>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ResetFlow
            labels={{
              emailText: tSeller("seller.reset.emailText"),
              emailLabel: tSeller("seller.login.emailLabel"),
              submit: tSeller("seller.reset.submit"),
              submitting: tSeller("seller.reset.submitting"),
              botText: tSeller("seller.reset.botText"),
              botButton: tSeller("seller.signup.telegramButton"),
              codeLabel: tSeller("seller.reset.codeLabel"),
              passwordLabel: tSeller("seller.password.newLabel"),
              finish: tSeller("seller.reset.finish"),
              finishing: tSeller("seller.reset.finishing"),
              restart: tSeller("seller.signup.restart"),
              genericError: tSeller("seller.signup.errors.generic"),
            }}
          />
          <p className="mt-5 space-y-2 border-t border-slate-200 pt-4 text-center text-sm text-slate-600">
            <span className="block">
              {tSeller("seller.reset.help")}{" "}
              <a
                href={getTelegramContactUrl(tSeller("seller.reset.helpPrefill"))}
                target="_blank"
                rel="noopener"
                className="font-medium text-emerald-700 hover:underline"
              >
                {tSeller("seller.access.contact")}
              </a>
            </span>
            <Link href="/kabinet/login" className="font-medium text-emerald-700 hover:underline">
              {tSeller("seller.reset.back")}
            </Link>
          </p>
        </CardContent>
      </Card>
    </main>
  );
}
