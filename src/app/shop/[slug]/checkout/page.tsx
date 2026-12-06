import { Suspense } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { t } from "@/lib/i18n";

interface CheckoutPageProps {
  params: Promise<{ slug: string }>;
}

async function CheckoutPlaceholderContent({ params }: CheckoutPageProps) {
  const { slug } = await params;

  return (
    <div className="min-h-screen bg-slate-100 px-4 py-10">
      <main className="mx-auto max-w-[430px]">
        <Card className="rounded-2xl border-slate-200 bg-white p-6 text-center shadow-sm">
          <CheckCircle2
            className="mx-auto size-12 text-brand"
            aria-hidden="true"
          />
          <span className="mt-4 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900">
            {t("checkout.comingSoon")}
          </span>
          <h1 className="mt-3 text-xl font-extrabold tracking-tight text-slate-950">
            {t("checkout.title")}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            {t("checkout.subtitle")}
          </p>
          <Link
            href={`/shop/${encodeURIComponent(slug)}`}
            className="mt-6 inline-flex h-11 w-full items-center justify-center rounded-xl bg-brand px-5 text-sm font-bold text-white transition hover:bg-brand-strong"
          >
            {t("checkout.backToShop")}
          </Link>
        </Card>
      </main>
    </div>
  );
}

export default function CheckoutPlaceholderPage({ params }: CheckoutPageProps) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-100 px-4 py-10">
          <div className="mx-auto h-64 max-w-[430px] animate-pulse rounded-2xl bg-white" />
        </div>
      }
    >
      <CheckoutPlaceholderContent params={params} />
    </Suspense>
  );
}
