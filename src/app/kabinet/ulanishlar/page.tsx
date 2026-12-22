import { Suspense } from "react";
import { connection } from "next/server";
import { ConnectionsClient } from "@/components/seller/ConnectionsClient";
import { SellerShell } from "@/components/seller/SellerShell";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { tSeller } from "@/lib/seller/i18n";
import { getSellerConnections } from "@/lib/seller/queries";
import { requireSeller } from "@/lib/seller/require-seller";

async function ConnectionsContent() {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const data = await getSellerConnections(session.workspaceId);

  const testUntilFormatted =
    data?.meta.testEventActive && data.meta.testEventUntil
      ? formatTashkentDateTime(data.meta.testEventUntil)
      : null;

  const rawBot = data?.telegram.botUsername?.replace(/^@/, "");
  const eventDates: Record<string, string> = {};
  for (const ev of data?.meta.recentEvents ?? []) {
    eventDates[ev.id] = formatTashkentDateTime(ev.createdAt);
  }
  const crmDates: Record<string, string> = {};
  for (const d of data?.crm.recentDeliveries ?? []) {
    crmDates[d.id] = formatTashkentDateTime(d.createdAt);
  }

  return (
    <SellerShell
      active="connections"
      workspaceName={session.workspaceName}
      telegramConnected={data?.telegram.connected ?? session.telegramConnected}
      labels={{
        brand: tSeller("seller.brand"),
        overview: tSeller("seller.nav.overview"),
        orders: tSeller("seller.nav.orders"),
        funnels: tSeller("seller.nav.funnels"),
        connections: tSeller("seller.nav.connections"),
        settings: tSeller("seller.nav.settings"),
        logout: tSeller("seller.nav.logout"),
        telegramDisconnected: tSeller("seller.banner.telegramDisconnected"),
      }}
    >
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {tSeller("seller.connections.title")}
          </h1>
          <p className="text-sm text-slate-500">
            {tSeller("seller.connections.subtitle")}
          </p>
        </div>

        {data ? (
          <ConnectionsClient
            initial={data}
            formattedDates={{
              tgLastSuccess: data.telegram.lastSuccessAt
                ? formatTashkentDateTime(data.telegram.lastSuccessAt)
                : null,
              metaLastSuccess: data.meta.lastSuccessAt
                ? formatTashkentDateTime(data.meta.lastSuccessAt)
                : null,
              crmLastSuccess: data.crm.lastSuccessAt
                ? formatTashkentDateTime(data.crm.lastSuccessAt)
                : null,
              testUntilFormatted,
              eventDates,
              crmDates,
            }}
            labels={{
              statusConnected: tSeller("seller.connections.statusConnected"),
              statusDisconnected: tSeller("seller.connections.statusDisconnected"),
              statusError: tSeller("seller.connections.statusError"),
              lastSuccessTemplate: tSeller("seller.connections.lastSuccess", {
                date: "{date}",
              }),
              noEventsYet: tSeller("seller.connections.noEventsYet"),
              copied: tSeller("seller.connections.copied"),
              copy: tSeller("seller.connections.copy"),
              networkError: tSeller("seller.connections.networkError"),
              telegram: {
                title: tSeller("seller.connections.telegram.title"),
                step1: rawBot
                  ? tSeller("seller.connections.telegram.step1", { bot: rawBot })
                  : tSeller("seller.connections.telegram.step1Fallback"),
                step2: tSeller("seller.connections.telegram.step2"),
                step3: tSeller("seller.connections.telegram.step3"),
                getCode: tSeller("seller.connections.telegram.getCode"),
                gettingCode: tSeller("seller.connections.telegram.gettingCode"),
                commandLabel: tSeller("seller.connections.telegram.commandLabel"),
                sendTest: tSeller("seller.connections.telegram.sendTest"),
                sendingTest: tSeller("seller.connections.telegram.sendingTest"),
                testSent: tSeller("seller.connections.telegram.testSent"),
                disconnect: tSeller("seller.connections.telegram.disconnect"),
                disconnectConfirm: tSeller(
                  "seller.connections.telegram.disconnectConfirm",
                ),
                confirmDisconnect: tSeller(
                  "seller.connections.telegram.confirmDisconnect",
                ),
                cancel: tSeller("seller.connections.telegram.cancel"),
                disconnectedMsg: tSeller(
                  "seller.connections.telegram.disconnectedMsg",
                ),
              },
              meta: {
                title: tSeller("seller.connections.meta.title"),
                guide: tSeller("seller.connections.meta.guide"),
                pixelIdLabel: tSeller("seller.connections.meta.pixelIdLabel"),
                pixelIdPlaceholder: tSeller(
                  "seller.connections.meta.pixelIdPlaceholder",
                ),
                tokenLabel: tSeller("seller.connections.meta.tokenLabel"),
                tokenSavedBadge: tSeller(
                  "seller.connections.meta.tokenSavedBadge",
                ),
                tokenReplace: tSeller("seller.connections.meta.tokenReplace"),
                tokenPlaceholder: tSeller(
                  "seller.connections.meta.tokenPlaceholder",
                ),
                currencyLabel: tSeller("seller.connections.meta.currencyLabel"),
                usdRateLabel: tSeller("seller.connections.meta.usdRateLabel"),
                usdRatePlaceholder: tSeller(
                  "seller.connections.meta.usdRatePlaceholder",
                ),
                cbuLink: tSeller("seller.connections.meta.cbuLink"),
                save: tSeller("seller.connections.meta.save"),
                saving: tSeller("seller.connections.meta.saving"),
                savedMsg: tSeller("seller.connections.meta.savedMsg"),
                testTitle: tSeller("seller.connections.meta.testTitle"),
                testHint: tSeller("seller.connections.meta.testHint"),
                testPlaceholder: tSeller(
                  "seller.connections.meta.testPlaceholder",
                ),
                testSave: tSeller("seller.connections.meta.testSave"),
                testActiveTemplate: tSeller("seller.connections.meta.testActive", {
                  until: "{until}",
                }),
                testSavedMsg: tSeller("seller.connections.meta.testSavedMsg"),
                testClearedMsg: tSeller("seller.connections.meta.testClearedMsg"),
                recentTitle: tSeller("seller.connections.meta.recentTitle"),
                recentEmpty: tSeller("seller.connections.meta.recentEmpty"),
                orderPrefix: tSeller("seller.connections.meta.orderPrefix", {
                  number: "{number}",
                }),
              },
              adLink: {
                title: tSeller("seller.connections.adLink.title"),
                hint: tSeller("seller.connections.adLink.hint"),
                empty: tSeller("seller.connections.adLink.empty"),
                websiteUrlLabel: tSeller(
                  "seller.connections.adLink.websiteUrlLabel",
                ),
                urlParamsLabel: tSeller(
                  "seller.connections.adLink.urlParamsLabel",
                ),
              },
              crm: {
                title: tSeller("seller.connections.crm.title"),
                urlLabel: tSeller("seller.connections.crm.urlLabel"),
                urlPlaceholder: tSeller("seller.connections.crm.urlPlaceholder"),
                save: tSeller("seller.connections.crm.save"),
                saving: tSeller("seller.connections.crm.saving"),
                savedMsg: tSeller("seller.connections.crm.savedMsg"),
                rotateSecret: tSeller("seller.connections.crm.rotateSecret"),
                rotatingSecret: tSeller("seller.connections.crm.rotatingSecret"),
                sendTest: tSeller("seller.connections.crm.sendTest"),
                sendingTest: tSeller("seller.connections.crm.sendingTest"),
                testSent: tSeller("seller.connections.crm.testSent"),
                disconnect: tSeller("seller.connections.crm.disconnect"),
                disconnectConfirm: tSeller(
                  "seller.connections.crm.disconnectConfirm",
                ),
                confirmDisconnect: tSeller(
                  "seller.connections.crm.confirmDisconnect",
                ),
                cancel: tSeller("seller.connections.crm.cancel"),
                disconnectedMsg: tSeller(
                  "seller.connections.crm.disconnectedMsg",
                ),
                secretOnceTitle: tSeller(
                  "seller.connections.crm.secretOnceTitle",
                ),
                secretOnceHint: tSeller("seller.connections.crm.secretOnceHint"),
                errorBanner: tSeller("seller.connections.crm.errorBanner"),
                recentTitle: tSeller("seller.connections.crm.recentTitle"),
                recentEmpty: tSeller("seller.connections.crm.recentEmpty"),
                testOrderLabel: tSeller("seller.connections.crm.testOrderLabel"),
                orderPrefix: tSeller("seller.connections.meta.orderPrefix", {
                  number: "{number}",
                }),
              },
            }}
          />
        ) : null}
      </div>
    </SellerShell>
  );
}

export default function KabinetUlanishlarPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <ConnectionsContent />
    </Suspense>
  );
}
