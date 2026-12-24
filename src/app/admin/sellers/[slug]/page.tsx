import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { GenericStatusBadge } from "@/components/admin/AdminBadges";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { SellerAtmosCard } from "@/components/admin/SellerAtmosCard";
import { SellerEditForm } from "@/components/admin/SellerEditForm";
import { SellerGapiCard } from "@/components/admin/SellerGapiCard";
import { SellerMembersCard } from "@/components/admin/SellerMembersCard";
import { SellerMetaCard } from "@/components/admin/SellerMetaCard";
import { SellerPlanCard } from "@/components/admin/SellerPlanCard";
import { SellerOsonPochtaCard } from "@/components/admin/SellerOsonPochtaCard";
import { SellerReadinessCard } from "@/components/admin/SellerReadinessCard";
import { SellerTelegramCard } from "@/components/admin/SellerTelegramCard";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tAdmin, type AdminMessageKey } from "@/lib/admin/i18n";
import { describeAccess, toTashkentDay } from "@/lib/admin/access-label";
import { getSellerPlanInfo } from "@/lib/admin/plans";
import { getAdminSellerDetail } from "@/lib/admin/queries";
import { display as displayPhone } from "@/lib/phone";
import { getSellerReadinessSafe } from "@/lib/admin/readiness";
import { requireAdmin } from "@/lib/admin/require-admin";
import { formatTashkentDateTime } from "@/lib/admin/stats";

interface AdminSellerDetailPageProps {
  params: Promise<{ slug: string }>;
}

const AUDIT_ACTION_KEYS: Record<string, AdminMessageKey> = {
  "seller.created": "admin.auditActions.sellerCreated",
  "seller.signup": "admin.auditActions.sellerSignup",
  "seller.plan_changed": "admin.auditActions.sellerPlanChanged",
  "seller.blocked": "admin.auditActions.sellerBlocked",
  "seller.unblocked": "admin.auditActions.sellerUnblocked",
  "seller.updated": "admin.auditActions.sellerUpdated",
  "funnel.created": "admin.auditActions.funnelCreated",
  "funnel.settings_updated": "admin.auditActions.funnelSettingsUpdated",
  "funnel.content_updated": "admin.auditActions.funnelContentUpdated",
  "funnel.status_changed": "admin.auditActions.funnelStatusChanged",
  "media.uploaded": "admin.auditActions.mediaUploaded",
  "telegram.code_regenerated": "admin.auditActions.telegramCodeRegenerated",
  "telegram.disconnected": "admin.auditActions.telegramDisconnected",
  "telegram.test_enqueued": "admin.auditActions.telegramTestEnqueued",
  "meta.updated": "admin.auditActions.metaUpdated",
  "customer_erase": "admin.auditActions.customerErase",
  "order.address.update": "admin.auditActions.orderAddressUpdated",
  "oson_pochta.saved": "admin.auditActions.osonPochtaSaved",
  "oson_pochta.webhook_secret_saved": "admin.auditActions.osonPochtaWebhookSecretSaved",
  "oson_pochta.test_mode_changed": "admin.auditActions.osonPochtaTestModeChanged",
  "oson_pochta.disconnected": "admin.auditActions.osonPochtaDisconnected",
  "oson_pochta.auto_deliver_changed": "admin.auditActions.osonPochtaAutoDeliverChanged",
  "oson_pochta.shipment_detached": "admin.auditActions.osonPochtaShipmentDetached",
  "gapi.token_saved": "admin.auditActions.gapiTokenSaved",
  "gapi.line_selected": "admin.auditActions.gapiLineSelected",
  "gapi.agent_refreshed": "admin.auditActions.gapiAgentRefreshed",
  "gapi.test_call_enqueued": "admin.auditActions.gapiTestCallEnqueued",
  "gapi.settings_updated": "admin.auditActions.gapiSettingsUpdated",
  "gapi.disconnected": "admin.auditActions.gapiDisconnected",
};

function summarizeJsonDiff(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): string {
  const b = before ? JSON.stringify(before) : "—";
  const a = after ? JSON.stringify(after) : "—";
  if (before && after) return `${b} → ${a}`;
  if (after) return a;
  return b;
}

async function SellerDetailContent({ params }: AdminSellerDetailPageProps) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const { slug } = await params;

  const detail = await getAdminSellerDetail(slug);
  if (!detail) {
    notFound();
  }

  const {
    workspace,
    telegramBotUsername,
    activeFunnelsCount,
    pendingTelegramCount,
    meta,
    atmos,
    crmWebhook,
    osonPochta,
    gapi,
    products,
    funnels,
    auditLog,
    members,
  } = detail;
  const [readiness, planInfo] = await Promise.all([
    getSellerReadinessSafe(workspace.id),
    getSellerPlanInfo(workspace.id),
  ]);
  const limit = planInfo.limits.find((l) => l.plan === planInfo.access.plan);

  return (
    <AdminShell activeNav="sellers" adminEmail={admin.email}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/admin/sellers"
          className="text-sm font-medium text-emerald-700 hover:underline"
        >
          {tAdmin("admin.sellers.detail.backToList")}
        </Link>

        <Link
          href={`/admin/funnels/new?seller=${encodeURIComponent(workspace.slug)}`}
          className="inline-flex h-9 items-center rounded-lg bg-emerald-600 px-3.5 text-sm font-medium text-white hover:bg-emerald-700"
        >
          {tAdmin("admin.sellers.detail.newFunnelButton")}
        </Link>
      </div>

      <div className="space-y-4">
        <SellerReadinessCard readiness={readiness} />

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-lg">
              <h1>
                {workspace.name}{" "}
                <span className="font-mono text-sm font-normal text-slate-500">
                  ({workspace.slug})
                </span>
              </h1>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <SellerEditForm
              workspaceId={workspace.id}
              slug={workspace.slug}
              initialName={workspace.name}
              initialUpdatedAt={workspace.updatedAt}
              labels={{
                nameLabel: tAdmin("admin.sellers.detail.nameLabel"),
                saveName: tAdmin("admin.sellers.detail.saveName"),
                savingName: tAdmin("admin.sellers.detail.savingName"),
                savedName: tAdmin("admin.sellers.detail.savedName"),
              }}
            />

            <div className="pt-2 flex flex-wrap items-center gap-3 text-xs">
              <div className="inline-block rounded-lg border border-slate-200 p-3">
                <div className="font-semibold text-slate-700">
                  {tAdmin("admin.sellers.createdAt")}
                </div>
                <div className="mt-1">
                  {formatTashkentDateTime(workspace.createdAt)}
                </div>
              </div>
              {!workspace.telegramChatId && (
                <div className="inline-block rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-semibold text-red-700">
                  {tAdmin("admin.sellers.detail.telegram.pendingLeadsBadge", {
                    count: pendingTelegramCount,
                  })}
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <SellerPlanCard
          key={`${planInfo.access.plan}:${planInfo.access.accessUntil}`}
          workspaceId={workspace.id}
          sellerSlug={workspace.slug}
          initialPlan={planInfo.access.plan}
          initialLastDay={
            planInfo.access.accessUntil
              ? toTashkentDay(Date.parse(planInfo.access.accessUntil) - 1)
              : null
          }
          today={toTashkentDay()}
          blocked={planInfo.access.blocked}
          plans={planInfo.limits.map((l) => ({
            value: l.plan,
            label: tAdmin(`admin.plans.names.${l.plan}`),
          }))}
          labels={{
            title: tAdmin("admin.plans.title"),
            statusText: describeAccess(planInfo.access).text,
            ownerText: planInfo.ownerPhone
              ? tAdmin("admin.plans.owner", { phone: displayPhone(planInfo.ownerPhone) })
              : null,
            usageText: limit
              ? tAdmin("admin.plans.usage", {
                  used: activeFunnelsCount,
                  max: limit.maxActiveFunnels,
                })
              : tAdmin("admin.plans.usageUnlimited", { used: activeFunnelsCount }),
            overLimitText:
              limit && activeFunnelsCount > limit.maxActiveFunnels
                ? tAdmin("admin.plans.overLimit")
                : null,
            planLabel: tAdmin("admin.plans.planLabel"),
            unlimited: tAdmin("admin.plans.unlimited"),
            lastDayLabel: tAdmin("admin.plans.lastDay"),
            add30: tAdmin("admin.plans.add30"),
            save: tAdmin("admin.plans.save"),
            saving: tAdmin("admin.plans.saving"),
            saved: tAdmin("admin.plans.saved"),
            block: tAdmin("admin.plans.block"),
            unblock: tAdmin("admin.plans.unblock"),
            blockConfirm: tAdmin("admin.plans.blockConfirm"),
            confirmYes: tAdmin("admin.plans.confirmYes"),
            cancel: tAdmin("admin.plans.cancel"),
            networkError: tAdmin("admin.plans.networkError"),
          }}
        />

        <SellerTelegramCard
          workspaceId={workspace.id}
          sellerSlug={workspace.slug}
          telegramChatId={workspace.telegramChatId}
          initialConnectCode={workspace.telegramConnectCode}
          botUsername={telegramBotUsername}
          activeFunnelsCount={activeFunnelsCount}
          labels={{
            title: tAdmin("admin.sellers.detail.telegram.title"),
            connectedBadge: tAdmin("admin.sellers.detail.telegram.connectedBadge"),
            notConnectedBadge: tAdmin(
              "admin.sellers.detail.telegram.notConnectedBadge",
            ),
            stepsTitle: tAdmin("admin.sellers.detail.telegram.stepsTitle"),
            step1: tAdmin("admin.sellers.detail.telegram.step1"),
            step2: tAdmin("admin.sellers.detail.telegram.step2"),
            copyCommand: tAdmin("admin.sellers.detail.telegram.copyCommand"),
            copied: tAdmin("admin.sellers.detail.telegram.copied"),
            startgroupButton: tAdmin(
              "admin.sellers.detail.telegram.startgroupButton",
            ),
            regenerateButton: tAdmin(
              "admin.sellers.detail.telegram.regenerateButton",
            ),
            regenerateConfirm: tAdmin(
              "admin.sellers.detail.telegram.regenerateConfirm",
            ),
            regeneratedMessage: tAdmin(
              "admin.sellers.detail.telegram.regeneratedMessage",
            ),
            disconnectButton: tAdmin(
              "admin.sellers.detail.telegram.disconnectButton",
            ),
            disconnectWarning: tAdmin(
              "admin.sellers.detail.telegram.disconnectWarning",
            ),
            disconnectActiveWarning: tAdmin(
              "admin.sellers.detail.telegram.disconnectActiveWarning",
            ),
            disconnectConfirm: tAdmin(
              "admin.sellers.detail.telegram.disconnectConfirm",
            ),
            disconnectedMessage: tAdmin(
              "admin.sellers.detail.telegram.disconnectedMessage",
            ),
            testButton: tAdmin("admin.sellers.detail.telegram.testButton"),
            testingButton: tAdmin("admin.sellers.detail.telegram.testingButton"),
            testQueuedMessage: tAdmin(
              "admin.sellers.detail.telegram.testQueuedMessage",
            ),
            refreshButton: tAdmin("admin.sellers.detail.telegram.refreshButton"),
            confirmYes: tAdmin("admin.sellers.detail.telegram.confirmYes"),
            confirmCancel: tAdmin("admin.sellers.detail.telegram.confirmCancel"),
          }}
        />

        <SellerMetaCard
          workspaceId={workspace.id}
          sellerSlug={workspace.slug}
          initialPixelId={meta.pixelId}
          initialCurrency={meta.currency}
          initialUsdRateUzs={meta.usdRateUzs}
          initialHasToken={meta.hasCapiToken}
          labels={{
            title: tAdmin("admin.sellers.detail.meta.title"),
            pixelLabel: tAdmin("admin.sellers.detail.meta.pixelLabel"),
            pixelPlaceholder: tAdmin("admin.sellers.detail.meta.pixelPlaceholder"),
            pixelHint: tAdmin("admin.sellers.detail.meta.pixelHint"),
            currencyLabel: tAdmin("admin.sellers.detail.meta.currencyLabel"),
            currencyUnchanged: tAdmin(
              "admin.sellers.detail.meta.currencyUnchanged",
            ),
            usdRateLabel: tAdmin("admin.sellers.detail.meta.usdRateLabel"),
            usdRatePlaceholder: tAdmin(
              "admin.sellers.detail.meta.usdRatePlaceholder",
            ),
            tokenLabel: tAdmin("admin.sellers.detail.meta.tokenLabel"),
            tokenStatusLabel: tAdmin("admin.sellers.detail.meta.tokenStatusLabel"),
            tokenSaved: tAdmin("admin.sellers.detail.meta.tokenSaved"),
            tokenMissing: tAdmin("admin.sellers.detail.meta.tokenMissing"),
            tokenPlaceholder: tAdmin("admin.sellers.detail.meta.tokenPlaceholder"),
            saveButton: tAdmin("admin.sellers.detail.meta.saveButton"),
            savingButton: tAdmin("admin.sellers.detail.meta.savingButton"),
            savedMessage: tAdmin("admin.sellers.detail.meta.savedMessage"),
          }}
        />

        <SellerAtmosCard
          status={atmos.status}
          testMode={atmos.testMode}
          storeIdLast4={atmos.storeIdLast4}
          labels={{
            title: tAdmin("admin.sellers.detail.atmos.title"),
            readOnlyTag: tAdmin("admin.sellers.detail.atmos.readOnlyTag"),
            statusLabel: tAdmin("admin.sellers.detail.atmos.statusLabel"),
            statusConnected: tAdmin("admin.sellers.detail.atmos.statusConnected"),
            statusNotConnected: tAdmin(
              "admin.sellers.detail.atmos.statusNotConnected",
            ),
            statusMock: tAdmin("admin.sellers.detail.atmos.statusMock"),
            statusDisabled: tAdmin("admin.sellers.detail.atmos.statusDisabled"),
            statusError: tAdmin("admin.sellers.detail.atmos.statusError"),
            storeIdLabel: tAdmin("admin.sellers.detail.atmos.storeIdLabel"),
            note: tAdmin("admin.sellers.detail.atmos.note"),
          }}
        />

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              {tAdmin("admin.sellers.detail.crmWebhook.title")}
            </h2>
            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
              {tAdmin("admin.sellers.detail.crmWebhook.readOnlyTag")}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">
                {tAdmin("admin.sellers.detail.crmWebhook.statusLabel")}
              </span>
              <span className="font-medium">
                {crmWebhook.status === "connected"
                  ? tAdmin("admin.sellers.detail.crmWebhook.statusConnected")
                  : crmWebhook.status === "error"
                    ? tAdmin("admin.sellers.detail.crmWebhook.statusError")
                    : crmWebhook.status === "disabled"
                      ? tAdmin("admin.sellers.detail.crmWebhook.statusDisabled")
                      : tAdmin("admin.sellers.detail.crmWebhook.statusNotConnected")}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-500">
                {tAdmin("admin.sellers.detail.crmWebhook.domainLabel")}
              </span>
              <span className="font-mono text-xs">
                {crmWebhook.domain ?? "—"}
              </span>
            </div>
          </div>
        </div>

        <SellerOsonPochtaCard
          workspaceId={workspace.id}
          sellerSlug={workspace.slug}
          visibleState={osonPochta.visibleState}
          initialAutoDeliver={osonPochta.autoDeliver}
          labels={{
            title: tAdmin("admin.sellers.detail.osonPochta.title"),
            adminTag: tAdmin("admin.sellers.detail.osonPochta.adminTag"),
            statusLabel: tAdmin("admin.sellers.detail.osonPochta.statusLabel"),
            statusText:
              osonPochta.visibleState === "connected"
                ? tAdmin("admin.sellers.detail.osonPochta.statusConnected")
                : osonPochta.visibleState === "verifying_key"
                  ? tAdmin("admin.sellers.detail.osonPochta.statusVerifying")
                  : osonPochta.visibleState === "waiting_webhook_secret"
                    ? tAdmin(
                        "admin.sellers.detail.osonPochta.statusWaitingSecret",
                      )
                    : osonPochta.visibleState === "error"
                      ? tAdmin("admin.sellers.detail.osonPochta.statusError")
                      : osonPochta.visibleState === "disabled"
                        ? tAdmin(
                            "admin.sellers.detail.osonPochta.statusDisabled",
                          )
                        : tAdmin(
                            "admin.sellers.detail.osonPochta.statusNotConnected",
                          ),
            testModeLabel: tAdmin(
              "admin.sellers.detail.osonPochta.testModeLabel",
            ),
            testModeText: osonPochta.testMode
              ? tAdmin("admin.sellers.detail.osonPochta.testModeOn")
              : tAdmin("admin.sellers.detail.osonPochta.testModeOff"),
            unitWeightLabel: tAdmin(
              "admin.sellers.detail.osonPochta.unitWeightLabel",
            ),
            unitWeightText:
              osonPochta.unitWeightG !== null
                ? tAdmin("admin.sellers.detail.osonPochta.unitWeightValue", {
                    weight: osonPochta.unitWeightG,
                  })
                : "—",
            lastWebhookLabel: tAdmin(
              "admin.sellers.detail.osonPochta.lastWebhookLabel",
            ),
            lastWebhookText: osonPochta.lastWebhookAt
              ? formatTashkentDateTime(osonPochta.lastWebhookAt)
              : "—",
            autoDeliverLabel: tAdmin(
              "admin.sellers.detail.osonPochta.autoDeliverLabel",
            ),
            autoDeliverOn: tAdmin(
              "admin.sellers.detail.osonPochta.autoDeliverOn",
            ),
            autoDeliverOff: tAdmin(
              "admin.sellers.detail.osonPochta.autoDeliverOff",
            ),
            enableButton: tAdmin(
              "admin.sellers.detail.osonPochta.enableButton",
            ),
            disableButton: tAdmin(
              "admin.sellers.detail.osonPochta.disableButton",
            ),
            enableConfirm: tAdmin(
              "admin.sellers.detail.osonPochta.enableConfirm",
            ),
            disableConfirm: tAdmin(
              "admin.sellers.detail.osonPochta.disableConfirm",
            ),
            confirmYes: tAdmin("admin.sellers.detail.osonPochta.confirmYes"),
            cancel: tAdmin("admin.sellers.detail.osonPochta.cancel"),
            saving: tAdmin("admin.sellers.detail.osonPochta.saving"),
            savedOn: tAdmin("admin.sellers.detail.osonPochta.savedOn"),
            savedOff: tAdmin("admin.sellers.detail.osonPochta.savedOff"),
            networkError: tAdmin(
              "admin.sellers.detail.osonPochta.networkError",
            ),
          }}
        />

        <SellerGapiCard
          workspaceId={workspace.id}
          sellerSlug={workspace.slug}
          snapshot={gapi}
          labels={{
            title: tAdmin("admin.sellers.detail.gapi.title"),
            adminTag: tAdmin("admin.sellers.detail.gapi.adminTag"),
            statusLabel: tAdmin("admin.sellers.detail.gapi.statusLabel"),
            statusNotConnected: tAdmin(
              "admin.sellers.detail.gapi.statusNotConnected",
            ),
            statusConnected: tAdmin(
              "admin.sellers.detail.gapi.statusConnected",
            ),
            statusError: tAdmin("admin.sellers.detail.gapi.statusError"),
            statusDisabled: tAdmin("admin.sellers.detail.gapi.statusDisabled"),
            errorInvalidToken: tAdmin(
              "admin.sellers.detail.gapi.errorInvalidToken",
            ),
            errorVoiceNotAvailable: tAdmin(
              "admin.sellers.detail.gapi.errorVoiceNotAvailable",
            ),
            errorAccessIdentify: tAdmin(
              "admin.sellers.detail.gapi.errorAccessIdentify",
            ),
            errorLineSelection: tAdmin(
              "admin.sellers.detail.gapi.errorLineSelection",
            ),
            errorLineNotFound: tAdmin(
              "admin.sellers.detail.gapi.errorLineNotFound",
            ),
            errorRemoteUnavailable: tAdmin(
              "admin.sellers.detail.gapi.errorRemoteUnavailable",
            ),
            errorAgentNotFound: tAdmin("admin.sellers.detail.gapi.errorAgentNotFound"),
            errorGeneric: tAdmin("admin.sellers.detail.gapi.errorGeneric"),
            tokenLabel: tAdmin("admin.sellers.detail.gapi.tokenLabel"),
            tokenPlaceholder: tAdmin(
              "admin.sellers.detail.gapi.tokenPlaceholder",
            ),
            saveToken: tAdmin("admin.sellers.detail.gapi.saveToken"),
            savingToken: tAdmin("admin.sellers.detail.gapi.savingToken"),
            tokenSaved: tAdmin("admin.sellers.detail.gapi.tokenSaved"),
            lineTitle: tAdmin("admin.sellers.detail.gapi.lineTitle"),
            lineLabel: tAdmin("admin.sellers.detail.gapi.lineLabel"),
            linePlaceholder: tAdmin(
              "admin.sellers.detail.gapi.linePlaceholder",
            ),
            lineNoReg: tAdmin("admin.sellers.detail.gapi.lineNoReg"),
            saveLine: tAdmin("admin.sellers.detail.gapi.saveLine"),
            savingLine: tAdmin("admin.sellers.detail.gapi.savingLine"),
            lineSaved: tAdmin("admin.sellers.detail.gapi.lineSaved"),
            promptOutdated: tAdmin("admin.sellers.detail.gapi.promptOutdated"),
            refreshAgent: tAdmin("admin.sellers.detail.gapi.refreshAgent"),
            refreshingAgent: tAdmin(
              "admin.sellers.detail.gapi.refreshingAgent",
            ),
            refreshedAgent: tAdmin("admin.sellers.detail.gapi.refreshedAgent"),
            testTitle: tAdmin("admin.sellers.detail.gapi.testTitle"),
            testPhoneLabel: tAdmin("admin.sellers.detail.gapi.testPhoneLabel"),
            testPhonePlaceholder: tAdmin(
              "admin.sellers.detail.gapi.testPhonePlaceholder",
            ),
            testButton: tAdmin("admin.sellers.detail.gapi.testButton"),
            testConfirmTitle: tAdmin(
              "admin.sellers.detail.gapi.testConfirmTitle",
            ),
            testConfirmBody: tAdmin(
              "admin.sellers.detail.gapi.testConfirmBody",
            ),
            testConfirmYes: tAdmin("admin.sellers.detail.gapi.testConfirmYes"),
            testConfirmCancel: tAdmin(
              "admin.sellers.detail.gapi.testConfirmCancel",
            ),
            testSending: tAdmin("admin.sellers.detail.gapi.testSending"),
            testQueued: tAdmin("admin.sellers.detail.gapi.testQueued"),
            lastTestTitle: tAdmin("admin.sellers.detail.gapi.lastTestTitle"),
            lastTestState: tAdmin("admin.sellers.detail.gapi.lastTestState"),
            lastTestDuration: tAdmin(
              "admin.sellers.detail.gapi.lastTestDuration",
            ),
            lastTestDecision: tAdmin(
              "admin.sellers.detail.gapi.lastTestDecision",
            ),
            lastTestAddress: tAdmin(
              "admin.sellers.detail.gapi.lastTestAddress",
            ),
            settingsTitle: tAdmin("admin.sellers.detail.gapi.settingsTitle"),
            autoAbandonedLabel: tAdmin(
              "admin.sellers.detail.gapi.autoAbandonedLabel",
            ),
            autoCodLabel: tAdmin("admin.sellers.detail.gapi.autoCodLabel"),
            autoFormLabel: tAdmin("admin.sellers.detail.gapi.autoFormLabel"),
            planLockedHint: tAdmin("admin.sellers.detail.gapi.planLockedHint"),
            testErrors: {
              test_expired: tAdmin("admin.sellers.detail.gapi.testErrors.expired"),
              unknown_dial: tAdmin("admin.sellers.detail.gapi.testErrors.unknownDial"),
              no_active_funnel: tAdmin("admin.sellers.detail.gapi.testErrors.noFunnel"),
            },
            autoLockedHint: tAdmin("admin.sellers.detail.gapi.autoLockedHint"),
            dailyLimitLabel: tAdmin(
              "admin.sellers.detail.gapi.dailyLimitLabel",
            ),
            saveSettings: tAdmin("admin.sellers.detail.gapi.saveSettings"),
            savingSettings: tAdmin("admin.sellers.detail.gapi.savingSettings"),
            settingsSaved: tAdmin("admin.sellers.detail.gapi.settingsSaved"),
            statsTitle: tAdmin("admin.sellers.detail.gapi.statsTitle"),
            statsCalls: tAdmin("admin.sellers.detail.gapi.statsCalls"),
            statsMinutes: tAdmin("admin.sellers.detail.gapi.statsMinutes"),
            statsCharged: tAdmin("admin.sellers.detail.gapi.statsCharged"),
            disconnectButton: tAdmin(
              "admin.sellers.detail.gapi.disconnectButton",
            ),
            disconnectConfirm: tAdmin(
              "admin.sellers.detail.gapi.disconnectConfirm",
            ),
            disconnectYes: tAdmin("admin.sellers.detail.gapi.disconnectYes"),
            disconnecting: tAdmin("admin.sellers.detail.gapi.disconnecting"),
            disconnected: tAdmin("admin.sellers.detail.gapi.disconnected"),
            networkError: tAdmin("admin.sellers.detail.gapi.networkError"),
            decisionLabels: {
              confirmed: tAdmin("admin.agentCard.decisions.confirmed"),
              refused: tAdmin("admin.agentCard.decisions.refused"),
              callback: tAdmin("admin.agentCard.decisions.callback"),
              do_not_call: tAdmin("admin.agentCard.decisions.do_not_call"),
            },
            stateLabels: {
              queued: tAdmin("admin.agentCard.states.queued"),
              dialing: tAdmin("admin.agentCard.states.dialing"),
              ended: tAdmin("admin.agentCard.states.ended"),
              failed: tAdmin("admin.agentCard.states.failed"),
              skipped: tAdmin("admin.agentCard.states.skipped"),
            },
          }}
        />

        <SellerMembersCard
          workspaceId={workspace.id}
          sellerSlug={workspace.slug}
          ownerLabel={tAdmin("admin.sellers.detail.members.roles.owner")}
          networkError={tAdmin("admin.sellers.detail.gapi.networkError")}
          initialMembers={members.map((m) => ({
            ...m,
            roleLabel:
              m.role === "operator"
                ? tAdmin("admin.sellers.detail.members.roles.operator")
                : tAdmin("admin.sellers.detail.members.roles.owner"),
          }))}
          labels={{
            title: tAdmin("admin.sellers.detail.members.title"),
            description: tAdmin("admin.sellers.detail.members.description"),
            emailLabel: tAdmin("admin.sellers.detail.members.emailLabel"),
            emailPlaceholder: tAdmin(
              "admin.sellers.detail.members.emailPlaceholder",
            ),
            addButton: tAdmin("admin.sellers.detail.members.addButton"),
            addingButton: tAdmin("admin.sellers.detail.members.addingButton"),
            empty: tAdmin("admin.sellers.detail.members.empty"),
            mustChangeBadge: tAdmin(
              "admin.sellers.detail.members.mustChangeBadge",
            ),
            activeBadge: tAdmin("admin.sellers.detail.members.activeBadge"),
            resetButton: tAdmin("admin.sellers.detail.members.resetButton"),
            removeButton: tAdmin("admin.sellers.detail.members.removeButton"),
            removeConfirm: tAdmin("admin.sellers.detail.members.removeConfirm"),
            tempPasswordTitle: tAdmin(
              "admin.sellers.detail.members.tempPasswordTitle",
            ),
            tempPasswordWarning: tAdmin(
              "admin.sellers.detail.members.tempPasswordWarning",
            ),
            copyButton: tAdmin("admin.sellers.detail.members.copyButton"),
            copiedButton: tAdmin("admin.sellers.detail.members.copiedButton"),
          }}
        />

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {tAdmin("admin.sellers.detail.funnelsTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {funnels.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tAdmin("admin.sellers.detail.emptyFunnels")}
              </p>
            ) : (
              <div className="space-y-3">
                {funnels.map((funnel) => (
                  <div
                    key={funnel.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-semibold text-slate-900">
                          {funnel.slug}
                        </span>
                        <GenericStatusBadge value={funnel.status} />
                        <span className="font-medium tabular-nums">
                          {funnel.priceFormatted}
                        </span>
                        {funnel.oldPriceFormatted ? (
                          <span className="text-slate-400 line-through tabular-nums">
                            {funnel.oldPriceFormatted}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <Link
                          href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/settings`}
                          className="font-medium text-emerald-700 hover:underline"
                        >
                          {tAdmin("admin.sellers.settingsLink")}
                        </Link>
                        <Link
                          href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/content`}
                          className="font-medium text-emerald-700 hover:underline"
                        >
                          {tAdmin("admin.sellers.contentLink")}
                        </Link>
                        <Link
                          href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/preview`}
                          className="font-medium text-slate-700 hover:underline"
                        >
                          {tAdmin("admin.sellers.previewLink")}
                        </Link>
                        <Link
                          href={`/shop/${encodeURIComponent(funnel.slug)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-slate-600 hover:underline"
                        >
                          {tAdmin("admin.sellers.landingLink")} ↗
                        </Link>
                      </div>
                    </div>

                    {funnel.offers.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {funnel.offers.map((offer) => (
                          <span
                            key={offer.id}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-slate-700"
                          >
                            <span>
                              {offer.quantity}x ({offer.title}):
                            </span>
                            <strong className="tabular-nums">
                              {offer.priceFormatted}
                            </strong>
                            {offer.isDefault ? (
                              <span className="text-emerald-700">
                                · {tAdmin("admin.sellers.defaultOffer")}
                              </span>
                            ) : null}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {tAdmin("admin.sellers.detail.productsTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {products.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tAdmin("admin.sellers.detail.emptyProducts")}
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {products.map((p) => (
                  <li key={p.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="font-medium text-slate-900">{p.name}</span>
                    <span className="font-mono text-xs text-slate-500">
                      {p.mxikCode ? `MXIK: ${p.mxikCode}` : "MXIK yo'q"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white">
          <CardHeader>
            <CardTitle className="text-base">
              {tAdmin("admin.sellers.detail.auditTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {auditLog.length === 0 ? (
              <p className="text-sm text-slate-500">
                {tAdmin("admin.sellers.detail.emptyAudit")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3">
                        {tAdmin("admin.sellers.detail.colTime")}
                      </th>
                      <th className="px-2 py-2">
                        {tAdmin("admin.sellers.detail.colActor")}
                      </th>
                      <th className="px-2 py-2">
                        {tAdmin("admin.sellers.detail.colAction")}
                      </th>
                      <th className="py-2 pl-2">
                        {tAdmin("admin.sellers.detail.colDetails")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLog.map((entry) => {
                      const actionKey = AUDIT_ACTION_KEYS[entry.action];
                      const label = actionKey ? tAdmin(actionKey) : entry.action;
                      return (
                        <tr key={entry.id}>
                          <td className="whitespace-nowrap py-2 pr-3 text-slate-500">
                            {formatTashkentDateTime(entry.createdAt)}
                          </td>
                          <td className="px-2 py-2 font-mono text-slate-700">
                            {entry.actorEmail}
                          </td>
                          <td className="px-2 py-2 font-medium text-slate-900">
                            {label}
                          </td>
                          <td className="max-w-md break-all py-2 pl-2 font-mono text-[11px] text-slate-600">
                            {summarizeJsonDiff(entry.before, entry.after)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AdminShell>
  );
}

export default function AdminSellerDetailPage(props: AdminSellerDetailPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <SellerDetailContent params={props.params} />
    </Suspense>
  );
}
