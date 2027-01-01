import { Suspense } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { CheckoutClient } from "@/components/shop/CheckoutClient";
import { PixelScript } from "@/components/shop/PixelScript";
import {
  isE2EFixtureAtmosConnected,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";
import { AppError } from "@/lib/errors";
import { t } from "@/lib/i18n";
import { getOrderByToken } from "@/lib/orders/by-token";
import { computeCheckoutOptions } from "@/lib/orders/pricing";
import { isAtmosConnected } from "@/lib/payments/atmos";

export const metadata: Metadata = {
  title: `${t("checkout.summaryTitle")} — ${t("common.appName")}`,
  robots: { index: false, follow: false },
};

interface CheckoutPageProps {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ t?: string }>;
}

async function CheckoutServerContent({
  params,
  searchParams,
}: CheckoutPageProps) {
  await connection();
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const token = query.t;

  let order;
  try {
    order = await getOrderByToken(token, slug);
  } catch (err) {
    // Baza xatosida "topilmadi" emas, "Qayta urinish" ko'rsatiladi (error.tsx): buyurtma joyida turibdi
    if (!(err instanceof AppError && err.code === "NOT_FOUND")) throw err;
    notFound();
  }

  if (order.stage === "placed") {
    redirect(
      `/shop/${encodeURIComponent(slug)}/result?t=${encodeURIComponent(order.publicToken)}`,
    );
  }

  const atmosConnected =
    order.isFixture && isE2EFixturesEnabled()
      ? isE2EFixtureAtmosConnected(order.funnel.slug)
      : await isAtmosConnected(order.workspaceId);

  const options = computeCheckoutOptions({
    offer: {
      priceTiyin: order.frozen.subtotalTiyin,
      quantity: order.frozen.quantity,
    },
    deliveryFeeTiyin: order.frozen.deliveryFeeTiyin,
    paymentSettings: order.funnel.paymentSettings,
    atmosConnected,
  });

  return (
    <>
      <PixelScript
        pixelId={order.workspace.metaPixelId}
        productId={order.product.id}
        productName={order.product.name}
        priceTiyin={order.frozen.subtotalTiyin.toString()}
        metaCurrency={order.workspace.metaCurrency}
        trackViewContent={false}
      />
      <CheckoutClient
        slug={order.funnel.slug}
        token={order.publicToken}
        orderNumber={order.number}
        shopName={order.funnel.shopName}
        productName={order.product.name}
        offerTitle={order.offer.title}
        quantity={order.frozen.quantity}
        subtotalTiyin={order.frozen.subtotalTiyin.toString()}
        deliveryFeeTiyin={order.frozen.deliveryFeeTiyin.toString()}
        customerName={order.customerName}
        initialRegion={order.region}
        initialDistrict={order.district}
        initialAddress={order.address}
        options={options}
        metaCurrency={order.workspace.metaCurrency}
      />
    </>
  );
}

export default function CheckoutPage({
  params,
  searchParams,
}: CheckoutPageProps) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-100">
          <div className="mx-auto min-h-screen max-w-[430px] bg-white p-4">
            <div className="h-8 w-2/3 animate-pulse rounded bg-slate-200" />
            <div className="mt-4 h-36 animate-pulse rounded-2xl bg-slate-100" />
            <div className="mt-4 h-24 animate-pulse rounded-2xl bg-slate-100" />
          </div>
        </div>
      }
    >
      <CheckoutServerContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
