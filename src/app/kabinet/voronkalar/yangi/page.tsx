import { Suspense } from "react";
import { connection } from "next/server";
import { PageHeader } from "@/components/panel/PanelParts";
import { NewFunnelForm } from "@/components/seller/NewFunnelForm";
import { SellerShell } from "@/components/seller/SellerShell";
import { tSeller } from "@/lib/seller/i18n";
import { requireSeller } from "@/lib/seller/require-seller";

async function NewFunnelContent() {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });

  return (
    <SellerShell
      active="funnels"
      workspaceName={session.workspaceName}
      telegramConnected={session.telegramConnected}
      access={session.access}
      labels={{
        brand: tSeller("seller.brand"),
        overview: tSeller("seller.nav.overview"),
        orders: tSeller("seller.nav.orders"),
        funnels: tSeller("seller.nav.funnels"),
        settings: tSeller("seller.nav.settings"),
        logout: tSeller("seller.nav.logout"),
        telegramDisconnected: tSeller("seller.banner.telegramDisconnected"),
      }}
    >
      <div className="space-y-4">
        <PageHeader
          title={tSeller("seller.newFunnel.title")}
          description={tSeller("seller.newFunnel.subtitle")}
        />
        <NewFunnelForm
          labels={{
            name: tSeller("seller.newFunnel.nameLabel"),
            namePlaceholder: tSeller("seller.newFunnel.namePlaceholder"),
            price: tSeller("seller.newFunnel.priceLabel"),
            delivery: tSeller("seller.newFunnel.deliveryLabel"),
            deliveryHint: tSeller("seller.newFunnel.deliveryHint"),
            submit: tSeller("seller.newFunnel.submit"),
            submitting: tSeller("seller.newFunnel.submitting"),
            networkError: tSeller("seller.editor.networkError"),
            priceShown: tSeller("seller.newFunnel.priceShown"),
          }}
        />
      </div>
    </SellerShell>
  );
}

export default function KabinetNewFunnelPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <NewFunnelContent />
    </Suspense>
  );
}
