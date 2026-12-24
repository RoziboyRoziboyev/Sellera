import { Suspense } from "react";
import { connection } from "next/server";
import { ConnectionsClient } from "@/components/seller/ConnectionsClient";
import { CallerChoiceCard } from "@/components/seller/CallerChoiceCard";
import { LeadFormCard } from "@/components/seller/LeadFormCard";
import { SellerShell } from "@/components/seller/SellerShell";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import { formatTashkentDateTime } from "@/lib/admin/stats";
import { sanitizeAdminError } from "@/lib/admin/sanitize";
import { adminDb } from "@/lib/db/admin";
import { getFormSource } from "@/lib/leads/form-source";
import { display as displayPhone } from "@/lib/phone";
import { tSeller, tSellerDynamic } from "@/lib/seller/i18n";
import { getSellerConnections } from "@/lib/seller/queries";
import { SITE_CONFIG } from "@/config/site";
import { getSellerAgentChoice, type SellerAgentChoice } from "@/lib/agent/service";
import { requireSeller } from "@/lib/seller/require-seller";

const E2E_AGENT_CHOICE: SellerAgentChoice = {
  caller: "seller",
  blockedBy: null,
  lineNumber: "+998 71 200 00 01",
  dailyCallLimit: 30,
};

async function ConnectionsContent() {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const [data, formSource, agentChoice] = await Promise.all([
    getSellerConnections(session.workspaceId),
    getFormSource(adminDb, session.workspaceId).catch((err) => {
      console.error(
        "[kabinet] forma lidlari xatosi:",
        sanitizeAdminError(err instanceof Error ? err.message : String(err)),
      );
      return null;
    }),
    isE2EFixturesEnabled() && !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
      ? E2E_AGENT_CHOICE
      : getSellerAgentChoice(adminDb(), session.workspaceId).catch((err) => {
          console.error(
            "[kabinet] agent tanlovi xatosi:",
            sanitizeAdminError(err instanceof Error ? err.message : String(err)),
          );
          return null;
        }),
  ]);
  const caller = (key: string) => tSellerDynamic(`seller.connections.caller.${key}`);
  const leadForm = (key: string) => tSellerDynamic(`seller.connections.leadForm.${key}`);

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
      access={session.access}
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
      <div className="space-y-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            {tSeller("seller.connections.title")}
          </h1>
          <p className="text-sm text-slate-500">
            {tSeller("seller.connections.subtitle")}
          </p>
        </div>

        {agentChoice ? (
          <CallerChoiceCard
            current={agentChoice.caller}
            blockedText={
              agentChoice.blockedBy ? caller(`blocked.${agentChoice.blockedBy}`) : null
            }
            lineText={
              agentChoice.blockedBy === null
                ? tSeller("seller.connections.caller.line", {
                    number: agentChoice.lineNumber ?? "—",
                    limit: agentChoice.dailyCallLimit,
                  })
                : null
            }
            contactUrl={`https://t.me/${SITE_CONFIG.contactTelegram}`}
            labels={{
              title: caller("title"),
              hint: caller("hint"),
              seller: caller("seller"),
              sellerHint: caller("sellerHint"),
              agent: caller("agent"),
              agentHint: caller("agentHint"),
              saved: caller("saved"),
              saving: caller("saving"),
              contact: caller("contact"),
              networkError: tSeller("seller.connections.networkError"),
            }}
          />
        ) : null}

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
              pochtaLastWebhook: data.osonPochta.lastWebhookAt
                ? formatTashkentDateTime(data.osonPochta.lastWebhookAt)
                : null,
              testUntilFormatted,
              eventDates,
              crmDates,
            }}
            labels={{
              benefits: {
                telegram: tSeller("seller.connections.benefits.telegram"),
                meta: tSeller("seller.connections.benefits.meta"),
                adLink: tSeller("seller.connections.benefits.adLink"),
                crm: tSeller("seller.connections.benefits.crm"),
                osonPochta: tSeller("seller.connections.benefits.osonPochta"),
              },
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
              osonPochta: {
                title: tSeller("seller.connections.osonPochta.title"),
                statusDisconnected: tSeller(
                  "seller.connections.osonPochta.statusDisconnected",
                ),
                statusVerifying: tSeller(
                  "seller.connections.osonPochta.statusVerifying",
                ),
                statusWaitingSecret: tSeller(
                  "seller.connections.osonPochta.statusWaitingSecret",
                ),
                statusConnected: tSeller(
                  "seller.connections.osonPochta.statusConnected",
                ),
                statusError: tSeller("seller.connections.osonPochta.statusError"),
                testModeBadge: tSeller(
                  "seller.connections.osonPochta.testModeBadge",
                ),
                lastWebhookTemplate: tSeller(
                  "seller.connections.osonPochta.lastWebhook",
                  { date: "{date}" },
                ),
                noWebhookYet: tSeller(
                  "seller.connections.osonPochta.noWebhookYet",
                ),
                step1Title: tSeller("seller.connections.osonPochta.step1Title"),
                apiKeyLabel: tSeller("seller.connections.osonPochta.apiKeyLabel"),
                apiKeySavedBadge: tSeller(
                  "seller.connections.osonPochta.apiKeySavedBadge",
                ),
                apiKeyReplace: tSeller(
                  "seller.connections.osonPochta.apiKeyReplace",
                ),
                apiKeyPlaceholder: tSeller(
                  "seller.connections.osonPochta.apiKeyPlaceholder",
                ),
                weightLabel: tSeller("seller.connections.osonPochta.weightLabel"),
                weightPlaceholder: tSeller(
                  "seller.connections.osonPochta.weightPlaceholder",
                ),
                saveKey: tSeller("seller.connections.osonPochta.saveKey"),
                savingKey: tSeller("seller.connections.osonPochta.savingKey"),
                keySavedVerifying: tSeller(
                  "seller.connections.osonPochta.keySavedVerifying",
                ),
                weightSaved: tSeller("seller.connections.osonPochta.weightSaved"),
                step2Title: tSeller("seller.connections.osonPochta.step2Title"),
                webhookUrlLabel: tSeller(
                  "seller.connections.osonPochta.webhookUrlLabel",
                ),
                webhookGuide: tSeller(
                  "seller.connections.osonPochta.webhookGuide",
                ),
                webhookSecretLabel: tSeller(
                  "seller.connections.osonPochta.webhookSecretLabel",
                ),
                webhookSecretSavedBadge: tSeller(
                  "seller.connections.osonPochta.webhookSecretSavedBadge",
                ),
                webhookSecretReplace: tSeller(
                  "seller.connections.osonPochta.webhookSecretReplace",
                ),
                webhookSecretPlaceholder: tSeller(
                  "seller.connections.osonPochta.webhookSecretPlaceholder",
                ),
                saveSecret: tSeller("seller.connections.osonPochta.saveSecret"),
                savingSecret: tSeller(
                  "seller.connections.osonPochta.savingSecret",
                ),
                secretSaved: tSeller("seller.connections.osonPochta.secretSaved"),
                disableTestMode: tSeller(
                  "seller.connections.osonPochta.disableTestMode",
                ),
                enableTestMode: tSeller(
                  "seller.connections.osonPochta.enableTestMode",
                ),
                disableTestConfirm: tSeller(
                  "seller.connections.osonPochta.disableTestConfirm",
                ),
                enableTestConfirm: tSeller(
                  "seller.connections.osonPochta.enableTestConfirm",
                ),
                confirmYes: tSeller("seller.connections.osonPochta.confirmYes"),
                testModeDisabledMsg: tSeller(
                  "seller.connections.osonPochta.testModeDisabledMsg",
                ),
                testModeEnabledMsg: tSeller(
                  "seller.connections.osonPochta.testModeEnabledMsg",
                ),
                disconnect: tSeller("seller.connections.osonPochta.disconnect"),
                disconnectConfirm: tSeller(
                  "seller.connections.osonPochta.disconnectConfirm",
                ),
                confirmDisconnect: tSeller(
                  "seller.connections.osonPochta.confirmDisconnect",
                ),
                cancel: tSeller("seller.connections.osonPochta.cancel"),
                disconnectedMsg: tSeller(
                  "seller.connections.osonPochta.disconnectedMsg",
                ),
                replaceKeyOpenWarning: tSeller(
                  "seller.connections.osonPochta.replaceKeyOpenWarning",
                ),
              },
            }}
          />
        ) : null}

        {formSource ? (
          <LeadFormCard
            connected={formSource.connected}
            funnelId={formSource.funnelId}
            funnels={formSource.funnels}
            lastLead={
              formSource.lastLeadAt
                ? tSeller("seller.connections.leadForm.lastLead", {
                    date: formatTashkentDateTime(formSource.lastLeadAt),
                  })
                : null
            }
            failures={formSource.failures.map((f) => ({
              id: f.id,
              name: f.name ?? "—",
              phone: f.phone ? displayPhone(f.phone) : "—",
              reason: leadForm(`errors.${f.errorCode}`),
              date: formatTashkentDateTime(f.createdAt),
            }))}
            labels={{
              title: leadForm("title"),
              hint: leadForm("hint"),
              benefit: leadForm("benefit"),
              funnelLabel: leadForm("funnelLabel"),
              funnelPlaceholder: leadForm("funnelPlaceholder"),
              inactiveSuffix: leadForm("inactiveSuffix"),
              noFunnels: leadForm("noFunnels"),
              inactiveWarning: leadForm("inactiveWarning"),
              connect: leadForm("connect"),
              save: leadForm("save"),
              rotate: leadForm("rotate"),
              saving: leadForm("saving"),
              saved: leadForm("saved"),
              rotateConfirm: leadForm("rotateConfirm"),
              disconnect: leadForm("disconnect"),
              disconnectConfirm: leadForm("disconnectConfirm"),
              yes: leadForm("yes"),
              cancel: leadForm("cancel"),
              disconnected: leadForm("disconnected"),
              urlTitle: leadForm("urlTitle"),
              urlHint: leadForm("urlHint"),
              noLeads: leadForm("noLeads"),
              failuresTitle: leadForm("failuresTitle"),
              copy: tSeller("seller.connections.copy"),
              copied: tSeller("seller.connections.copied"),
              statusConnected: tSeller("seller.connections.statusConnected"),
              statusDisconnected: tSeller("seller.connections.statusDisconnected"),
              networkError: tSeller("seller.connections.networkError"),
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
