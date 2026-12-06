import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { OrderResultClient } from "@/components/shop/OrderResultClient";
import { t } from "@/lib/i18n";
import { getOrderByToken } from "@/lib/orders/by-token";

export const metadata: Metadata = {
  title: `${t("result.title")} — ${t("common.appName")}`,
  robots: { index: false, follow: false },
};

interface ResultPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string }>;
}

async function ResultServerContent({ params, searchParams }: ResultPageProps) {
  await connection();
  const [{ slug }, query] = await Promise.all([params, searchParams]);

  let order;
  try {
    order = await getOrderByToken(query.t, slug);
  } catch {
    notFound();
  }

  const addressParts = [order.region, order.district, order.address].filter(
    Boolean,
  );

  return (
    <OrderResultClient
      slug={order.funnel.slug}
      token={order.publicToken}
      shopName={order.funnel.shopName}
      productName={order.product.name}
      offerTitle={order.offer.title}
      initialStage={order.stage}
      initialPaymentStatus={order.paymentStatus}
      initialPaidTiyin={order.paidTiyin.toString()}
      initialTotalTiyin={order.totalTiyin.toString()}
      orderNumber={order.number}
      addressText={addressParts.length > 0 ? addressParts.join(", ") : null}
    />
  );
}

export default function ResultPage({ params, searchParams }: ResultPageProps) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-100">
          <div className="mx-auto min-h-screen max-w-[430px] bg-white p-6">
            <div className="h-64 animate-pulse rounded-2xl bg-slate-100" />
          </div>
        </div>
      }
    >
      <ResultServerContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
