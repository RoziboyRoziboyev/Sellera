import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { OrderResultClient } from "@/components/shop/OrderResultClient";
import { PixelScript } from "@/components/shop/PixelScript";
import { AppError } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { shouldTrackBrowserPurchase } from "@/lib/integrations/browser-purchase";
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
  } catch (err) {
    // Baza xatosida "topilmadi" emas, "Qayta urinish" ko'rsatiladi (error.tsx): buyurtma joyida turibdi
    if (!(err instanceof AppError && err.code === "NOT_FOUND")) throw err;
    notFound();
  }

  const addressParts = [order.region, order.district, order.address].filter(
    Boolean,
  );

  return (
    <>
      <PixelScript
        pixelId={order.workspace.metaPixelId}
        productId={order.product.id}
        productName={order.product.name}
        priceTiyin={order.totalTiyin.toString()}
        metaCurrency={order.workspace.metaCurrency}
        trackViewContent={false}
      />
      <OrderResultClient
        slug={order.funnel.slug}
        token={order.publicToken}
        orderId={order.id}
        productId={order.product.id}
        shopName={order.funnel.shopName}
        productName={order.product.name}
        offerTitle={order.offer.title}
        initialStage={order.stage}
        initialPaymentStatus={order.paymentStatus}
        trackPurchase={shouldTrackBrowserPurchase(order)}
        initialPaidTiyin={order.paidTiyin.toString()}
        initialTotalTiyin={order.totalTiyin.toString()}
        orderNumber={order.number}
        addressText={addressParts.length > 0 ? addressParts.join(", ") : null}
        metaCurrency={order.workspace.metaCurrency}
      />
    </>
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
