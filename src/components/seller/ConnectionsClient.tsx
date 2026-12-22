"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { StatusBadge, type BadgeTone } from "@/components/panel/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  disconnectSellerCrmAction,
  disconnectSellerTelegramAction,
  regenerateSellerTelegramCodeAction,
  rotateSellerCrmSecretAction,
  saveSellerCrmWebhookAction,
  saveSellerMetaFromKabinetAction,
  saveSellerMetaTestCodeAction,
  sendSellerCrmTestAction,
  sendSellerTelegramTestAction,
} from "@/lib/seller/actions";
import type { SellerConnectionsData } from "@/lib/seller/queries";

export const META_AD_URL_PARAMETERS =
  "utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}&fb_campaign_id={{campaign.id}}&fb_adset_id={{adset.id}}&fb_ad_id={{ad.id}}";

export interface ConnectionsLabels {
  statusConnected: string;
  statusDisconnected: string;
  statusError: string;
  lastSuccessTemplate: string;
  noEventsYet: string;
  copied: string;
  copy: string;
  networkError: string;
  telegram: {
    title: string;
    step1: string;
    step2: string;
    step3: string;
    getCode: string;
    gettingCode: string;
    commandLabel: string;
    sendTest: string;
    sendingTest: string;
    testSent: string;
    disconnect: string;
    disconnectConfirm: string;
    confirmDisconnect: string;
    cancel: string;
    disconnectedMsg: string;
  };
  meta: {
    title: string;
    guide: string;
    pixelIdLabel: string;
    pixelIdPlaceholder: string;
    tokenLabel: string;
    tokenSavedBadge: string;
    tokenReplace: string;
    tokenPlaceholder: string;
    currencyLabel: string;
    usdRateLabel: string;
    usdRatePlaceholder: string;
    cbuLink: string;
    save: string;
    saving: string;
    savedMsg: string;
    testTitle: string;
    testHint: string;
    testPlaceholder: string;
    testSave: string;
    testActiveTemplate: string;
    testSavedMsg: string;
    testClearedMsg: string;
    recentTitle: string;
    recentEmpty: string;
    orderPrefix: string;
  };
  adLink: {
    title: string;
    hint: string;
    empty: string;
    websiteUrlLabel: string;
    urlParamsLabel: string;
  };
  crm: {
    title: string;
    urlLabel: string;
    urlPlaceholder: string;
    save: string;
    saving: string;
    savedMsg: string;
    rotateSecret: string;
    rotatingSecret: string;
    sendTest: string;
    sendingTest: string;
    testSent: string;
    disconnect: string;
    disconnectConfirm: string;
    confirmDisconnect: string;
    cancel: string;
    disconnectedMsg: string;
    secretOnceTitle: string;
    secretOnceHint: string;
    errorBanner: string;
    recentTitle: string;
    recentEmpty: string;
    testOrderLabel: string;
    orderPrefix: string;
  };
}

function CopyButton({
  value,
  copyLabel,
  copiedLabel,
}: {
  value: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API mavjud bo'lmasa jim o'tamiz
    }
  }

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleCopy}
      className="shrink-0"
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? copiedLabel : copyLabel}
    </Button>
  );
}

function capiStatusTone(status: string): BadgeTone {
  if (status === "sent" || status === "done") return "emerald";
  if (status === "failed" || status === "dead") return "red";
  return "neutral";
}

export function ConnectionsClient({
  initial,
  formattedDates,
  labels,
}: {
  initial: SellerConnectionsData;
  formattedDates: {
    tgLastSuccess: string | null;
    metaLastSuccess: string | null;
    crmLastSuccess: string | null;
    testUntilFormatted: string | null;
    eventDates: Record<string, string>;
    crmDates: Record<string, string>;
  };
  labels: ConnectionsLabels;
}) {
  const router = useRouter();

  // Telegram state
  const [tgConnected, setTgConnected] = useState(initial.telegram.connected);
  const [tgCode, setTgCode] = useState(initial.telegram.connectCode ?? "");
  const [tgConfirmDisconnect, setTgConfirmDisconnect] = useState(false);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgMsg, setTgMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Meta state
  const [pixelId, setPixelId] = useState(initial.meta.pixelId ?? "");
  const [hasSecret, setHasSecret] = useState(initial.meta.hasSecret);
  const [replacingToken, setReplacingToken] = useState(!initial.meta.hasSecret);
  const [capiToken, setCapiToken] = useState("");
  const [currency, setCurrency] = useState<"UZS" | "USD">(initial.meta.currency);
  const [usdRate, setUsdRate] = useState(
    initial.meta.usdRateUzs ? String(initial.meta.usdRateUzs) : "",
  );
  const [metaBusy, setMetaBusy] = useState(false);
  const [metaMsg, setMetaMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Meta test code state
  const [testCode, setTestCode] = useState(
    formattedDates.testUntilFormatted ? (initial.meta.testEventCode ?? "") : "",
  );
  const [testUntilText, setTestUntilText] = useState(
    formattedDates.testUntilFormatted,
  );
  const [testBusy, setTestBusy] = useState(false);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // CRM webhook state
  const [crmStatus, setCrmStatus] = useState(initial.crm.status);
  const [crmUrl, setCrmUrl] = useState(initial.crm.url ?? "");
  const [crmSecretOnce, setCrmSecretOnce] = useState<string | null>(null);
  const [crmConfirmDisconnect, setCrmConfirmDisconnect] = useState(false);
  const [crmBusy, setCrmBusy] = useState(false);
  const [crmMsg, setCrmMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleRegenerateTg() {
    setTgBusy(true);
    setTgMsg(null);
    try {
      const res = await regenerateSellerTelegramCodeAction();
      if (!res.ok) {
        setTgMsg({ ok: false, text: res.error });
        return;
      }
      setTgCode(res.connectCode);
      router.refresh();
    } catch {
      setTgMsg({ ok: false, text: labels.networkError });
    } finally {
      setTgBusy(false);
    }
  }

  async function handleSendTgTest() {
    setTgBusy(true);
    setTgMsg(null);
    try {
      const res = await sendSellerTelegramTestAction();
      if (!res.ok) {
        setTgMsg({ ok: false, text: res.error });
        return;
      }
      setTgMsg({ ok: true, text: labels.telegram.testSent });
    } catch {
      setTgMsg({ ok: false, text: labels.networkError });
    } finally {
      setTgBusy(false);
    }
  }

  async function handleDisconnectTg() {
    setTgBusy(true);
    setTgMsg(null);
    try {
      const res = await disconnectSellerTelegramAction();
      if (!res.ok) {
        setTgMsg({ ok: false, text: res.error });
        return;
      }
      setTgConnected(false);
      setTgCode(res.connectCode);
      setTgConfirmDisconnect(false);
      setTgMsg({ ok: true, text: labels.telegram.disconnectedMsg });
      router.refresh();
    } catch {
      setTgMsg({ ok: false, text: labels.networkError });
    } finally {
      setTgBusy(false);
    }
  }

  async function handleSaveMeta(e: React.FormEvent) {
    e.preventDefault();
    setMetaBusy(true);
    setMetaMsg(null);
    try {
      const res = await saveSellerMetaFromKabinetAction({
        meta: {
          pixelId,
          currency,
          usdRateUzs: currency === "USD" ? usdRate : null,
          capiToken: replacingToken ? capiToken : "",
        },
      });
      if (!res.ok) {
        setMetaMsg({ ok: false, text: res.error });
        return;
      }
      setHasSecret(res.hasSecret);
      setCapiToken("");
      if (res.hasSecret) setReplacingToken(false);
      setMetaMsg({ ok: true, text: labels.meta.savedMsg });
      router.refresh();
    } catch {
      setMetaMsg({ ok: false, text: labels.networkError });
    } finally {
      setMetaBusy(false);
    }
  }

  async function handleSaveTestCode(e: React.FormEvent) {
    e.preventDefault();
    setTestBusy(true);
    setTestMsg(null);
    try {
      const res = await saveSellerMetaTestCodeAction({
        testEventCode: testCode,
      });
      if (!res.ok) {
        setTestMsg({ ok: false, text: res.error });
        return;
      }
      setTestCode(res.testEventCode ?? "");
      setTestUntilText(
        res.testEventUntil
          ? new Date(res.testEventUntil).toLocaleTimeString("uz-UZ", {
              hour: "2-digit",
              minute: "2-digit",
            })
          : null,
      );
      setTestMsg({
        ok: true,
        text: res.testEventCode ? labels.meta.testSavedMsg : labels.meta.testClearedMsg,
      });
      router.refresh();
    } catch {
      setTestMsg({ ok: false, text: labels.networkError });
    } finally {
      setTestBusy(false);
    }
  }

  async function handleSaveCrm(e: React.FormEvent) {
    e.preventDefault();
    setCrmBusy(true);
    setCrmMsg(null);
    try {
      const res = await saveSellerCrmWebhookAction({ url: crmUrl });
      if (!res.ok) {
        setCrmMsg({ ok: false, text: res.error });
        return;
      }
      setCrmUrl(res.url);
      if (crmStatus === "disconnected") setCrmStatus("connected");
      if (res.secretOnce) setCrmSecretOnce(res.secretOnce);
      setCrmMsg({ ok: true, text: labels.crm.savedMsg });
      router.refresh();
    } catch {
      setCrmMsg({ ok: false, text: labels.networkError });
    } finally {
      setCrmBusy(false);
    }
  }

  async function handleRotateCrmSecret() {
    setCrmBusy(true);
    setCrmMsg(null);
    try {
      const res = await rotateSellerCrmSecretAction();
      if (!res.ok) {
        setCrmMsg({ ok: false, text: res.error });
        return;
      }
      setCrmSecretOnce(res.secretOnce);
      router.refresh();
    } catch {
      setCrmMsg({ ok: false, text: labels.networkError });
    } finally {
      setCrmBusy(false);
    }
  }

  async function handleSendCrmTest() {
    setCrmBusy(true);
    setCrmMsg(null);
    try {
      const res = await sendSellerCrmTestAction();
      if (!res.ok) {
        setCrmMsg({ ok: false, text: res.error });
        return;
      }
      setCrmMsg({ ok: true, text: labels.crm.testSent });
      router.refresh();
    } catch {
      setCrmMsg({ ok: false, text: labels.networkError });
    } finally {
      setCrmBusy(false);
    }
  }

  async function handleDisconnectCrm() {
    setCrmBusy(true);
    setCrmMsg(null);
    try {
      const res = await disconnectSellerCrmAction();
      if (!res.ok) {
        setCrmMsg({ ok: false, text: res.error });
        return;
      }
      setCrmStatus("disconnected");
      setCrmUrl("");
      setCrmSecretOnce(null);
      setCrmConfirmDisconnect(false);
      setCrmMsg({ ok: true, text: labels.crm.disconnectedMsg });
      router.refresh();
    } catch {
      setCrmMsg({ ok: false, text: labels.networkError });
    } finally {
      setCrmBusy(false);
    }
  }

  const metaStatusBadge =
    initial.meta.status === "connected"
      ? { label: labels.statusConnected, tone: "emerald" as const }
      : initial.meta.status === "error"
        ? { label: labels.statusError, tone: "red" as const }
        : { label: labels.statusDisconnected, tone: "amber" as const };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* 1. Telegram guruh */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{labels.telegram.title}</CardTitle>
          <StatusBadge
            label={tgConnected ? labels.statusConnected : labels.statusDisconnected}
            tone={tgConnected ? "emerald" : "amber"}
          />
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-xs text-slate-500">
            {formattedDates.tgLastSuccess
              ? labels.lastSuccessTemplate.replace("{date}", formattedDates.tgLastSuccess)
              : labels.noEventsYet}
          </p>

          {tgConnected ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={handleSendTgTest}
                  disabled={tgBusy}
                >
                  {tgBusy ? labels.telegram.sendingTest : labels.telegram.sendTest}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setTgConfirmDisconnect(true)}
                  disabled={tgBusy}
                >
                  {labels.telegram.disconnect}
                </Button>
              </div>

              {tgConfirmDisconnect ? (
                <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <p>{labels.telegram.disconnectConfirm}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      onClick={handleDisconnectTg}
                      disabled={tgBusy}
                    >
                      {labels.telegram.confirmDisconnect}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setTgConfirmDisconnect(false)}
                      disabled={tgBusy}
                    >
                      {labels.telegram.cancel}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="space-y-3">
              <ol className="space-y-1 text-xs text-slate-600">
                <li>{labels.telegram.step1}</li>
                <li>{labels.telegram.step2}</li>
                <li>{labels.telegram.step3}</li>
              </ol>

              <div className="space-y-1.5">
                <Label className="text-xs">{labels.telegram.commandLabel}</Label>
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={tgCode ? `/start ${tgCode}` : ""}
                    className="font-mono text-xs"
                  />
                  {tgCode ? (
                    <CopyButton
                      value={`/start ${tgCode}`}
                      copyLabel={labels.copy}
                      copiedLabel={labels.copied}
                    />
                  ) : null}
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleRegenerateTg}
                disabled={tgBusy}
              >
                {tgBusy ? labels.telegram.gettingCode : labels.telegram.getCode}
              </Button>
            </div>
          )}

          {tgMsg ? (
            <p className={`text-xs ${tgMsg.ok ? "text-emerald-700" : "text-rose-700"}`}>
              {tgMsg.text}
            </p>
          ) : null}
        </CardContent>
      </Card>

      {/* 2. Facebook (Meta) Pixel va CAPI */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{labels.meta.title}</CardTitle>
          <StatusBadge label={metaStatusBadge.label} tone={metaStatusBadge.tone} />
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="text-xs text-slate-500">
            {formattedDates.metaLastSuccess
              ? labels.lastSuccessTemplate.replace("{date}", formattedDates.metaLastSuccess)
              : labels.noEventsYet}
          </p>
          <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {labels.meta.guide}
          </p>

          <form onSubmit={handleSaveMeta} className="space-y-3">
            <div>
              <Label htmlFor="meta-pixel-id">{labels.meta.pixelIdLabel}</Label>
              <Input
                id="meta-pixel-id"
                value={pixelId}
                onChange={(e) => setPixelId(e.target.value)}
                placeholder={labels.meta.pixelIdPlaceholder}
              />
            </div>

            <div>
              <Label htmlFor="meta-capi-token">{labels.meta.tokenLabel}</Label>
              {hasSecret && !replacingToken ? (
                <div className="mt-1 flex items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                  <span className="font-medium text-emerald-800">
                    {labels.meta.tokenSavedBadge}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setReplacingToken(true)}
                  >
                    {labels.meta.tokenReplace}
                  </Button>
                </div>
              ) : (
                <Input
                  id="meta-capi-token"
                  type="password"
                  autoComplete="off"
                  value={capiToken}
                  onChange={(e) => setCapiToken(e.target.value)}
                  placeholder={labels.meta.tokenPlaceholder}
                />
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="meta-currency">{labels.meta.currencyLabel}</Label>
                <select
                  id="meta-currency"
                  value={currency}
                  onChange={(e) =>
                    setCurrency(e.target.value === "UZS" ? "UZS" : "USD")
                  }
                  className="mt-1 flex h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="USD">USD</option>
                  <option value="UZS">UZS</option>
                </select>
              </div>
              {currency === "USD" ? (
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <Label htmlFor="meta-usd-rate">{labels.meta.usdRateLabel}</Label>
                    <a
                      href="https://cbu.uz/uz/arkhiv-kursov-valyut/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-emerald-700 hover:underline"
                    >
                      {labels.meta.cbuLink}
                    </a>
                  </div>
                  <Input
                    id="meta-usd-rate"
                    inputMode="decimal"
                    value={usdRate}
                    onChange={(e) => setUsdRate(e.target.value)}
                    placeholder={labels.meta.usdRatePlaceholder}
                  />
                </div>
              ) : null}
            </div>

            <Button type="submit" size="sm" disabled={metaBusy}>
              {metaBusy ? labels.meta.saving : labels.meta.save}
            </Button>

            {metaMsg ? (
              <p className={`text-xs ${metaMsg.ok ? "text-emerald-700" : "text-rose-700"}`}>
                {metaMsg.text}
              </p>
            ) : null}
          </form>

          {/* Sinov rejimi */}
          <form
            onSubmit={handleSaveTestCode}
            className="space-y-2 border-t border-slate-200 pt-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="meta-test-code" className="text-xs font-semibold">
                {labels.meta.testTitle}
              </Label>
              {testUntilText ? (
                <StatusBadge
                  label={labels.meta.testActiveTemplate.replace("{until}", testUntilText)}
                  tone="blue"
                />
              ) : null}
            </div>
            <p className="text-xs text-slate-500">{labels.meta.testHint}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="meta-test-code"
                value={testCode}
                onChange={(e) => setTestCode(e.target.value)}
                placeholder={labels.meta.testPlaceholder}
                className="min-w-0 flex-1"
              />
              <Button type="submit" size="sm" variant="outline" disabled={testBusy}>
                {labels.meta.testSave}
              </Button>
            </div>
            {testMsg ? (
              <p className={`text-xs ${testMsg.ok ? "text-emerald-700" : "text-rose-700"}`}>
                {testMsg.text}
              </p>
            ) : null}
          </form>

          {/* Oxirgi 5 ta CAPI hodisasi */}
          <div className="space-y-2 border-t border-slate-200 pt-3">
            <h3 className="text-xs font-semibold text-slate-700">
              {labels.meta.recentTitle}
            </h3>
            {initial.meta.recentEvents.length === 0 ? (
              <p className="text-xs text-slate-500">{labels.meta.recentEmpty}</p>
            ) : (
              <ul className="space-y-2">
                {initial.meta.recentEvents.map((ev) => (
                  <li
                    key={ev.id}
                    className="rounded-md border border-slate-100 bg-slate-50 px-2.5 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {ev.eventName}
                        {ev.orderNumber !== null
                          ? ` · ${labels.meta.orderPrefix.replace("{number}", String(ev.orderNumber))}`
                          : ""}
                      </span>
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          label={ev.status}
                          tone={capiStatusTone(ev.status)}
                        />
                        <span className="text-slate-500">
                          {formattedDates.eventDates[ev.id] ?? ev.createdAt}
                        </span>
                      </div>
                    </div>
                    {ev.error ? (
                      <p className="mt-1 break-words text-rose-700">{ev.error}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>

      {/* 3. Reklama havolasi */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{labels.adLink.title}</CardTitle>
          <StatusBadge
            label={
              initial.activeFunnels.length > 0
                ? labels.statusConnected
                : labels.statusDisconnected
            }
            tone={initial.activeFunnels.length > 0 ? "emerald" : "neutral"}
          />
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-xs text-slate-600">{labels.adLink.hint}</p>
          {initial.activeFunnels.length === 0 ? (
            <p className="text-xs text-slate-500">{labels.adLink.empty}</p>
          ) : (
            <div className="space-y-4">
              {initial.activeFunnels.map((f) => {
                const websiteUrl = `${initial.siteUrl}/shop/${f.slug}`;
                return (
                  <div
                    key={f.id}
                    className="space-y-2 rounded-lg border border-slate-200 p-3"
                  >
                    <p className="text-xs font-semibold text-slate-800">
                      {f.productTitle} (/{f.slug})
                    </p>
                    <div className="space-y-1">
                      <Label className="text-xs">{labels.adLink.websiteUrlLabel}</Label>
                      <div className="flex items-center gap-2">
                        <Input
                          readOnly
                          value={websiteUrl}
                          className="min-w-0 flex-1 font-mono text-xs"
                        />
                        <CopyButton
                          value={websiteUrl}
                          copyLabel={labels.copy}
                          copiedLabel={labels.copied}
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">{labels.adLink.urlParamsLabel}</Label>
                      <div className="flex items-center gap-2">
                        <Input
                          readOnly
                          value={META_AD_URL_PARAMETERS}
                          className="min-w-0 flex-1 font-mono text-xs"
                        />
                        <CopyButton
                          value={META_AD_URL_PARAMETERS}
                          copyLabel={labels.copy}
                          copiedLabel={labels.copied}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. CRM webhook */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{labels.crm.title}</CardTitle>
          <StatusBadge
            label={
              crmStatus === "connected"
                ? labels.statusConnected
                : crmStatus === "error"
                  ? labels.statusError
                  : labels.statusDisconnected
            }
            tone={
              crmStatus === "connected"
                ? "emerald"
                : crmStatus === "error"
                  ? "red"
                  : "amber"
            }
          />
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-xs text-slate-500">
            {formattedDates.crmLastSuccess
              ? labels.lastSuccessTemplate.replace("{date}", formattedDates.crmLastSuccess)
              : labels.noEventsYet}
          </p>

          {crmStatus === "error" ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              <p className="font-semibold">{labels.crm.errorBanner}</p>
              {initial.crm.lastError ? (
                <p className="mt-0.5">{initial.crm.lastError}</p>
              ) : null}
            </div>
          ) : null}

          <form onSubmit={handleSaveCrm} className="space-y-3">
            <div>
              <Label htmlFor="crm-webhook-url">{labels.crm.urlLabel}</Label>
              <Input
                id="crm-webhook-url"
                type="url"
                value={crmUrl}
                onChange={(e) => setCrmUrl(e.target.value)}
                placeholder={labels.crm.urlPlaceholder}
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={crmBusy}>
                {crmBusy ? labels.crm.saving : labels.crm.save}
              </Button>
              {crmStatus !== "disconnected" ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleSendCrmTest}
                    disabled={crmBusy}
                  >
                    {crmBusy ? labels.crm.sendingTest : labels.crm.sendTest}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleRotateCrmSecret}
                    disabled={crmBusy}
                  >
                    {crmBusy ? labels.crm.rotatingSecret : labels.crm.rotateSecret}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setCrmConfirmDisconnect(true)}
                    disabled={crmBusy}
                  >
                    {labels.crm.disconnect}
                  </Button>
                </>
              ) : null}
            </div>
          </form>

          {crmConfirmDisconnect ? (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p>{labels.crm.disconnectConfirm}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={handleDisconnectCrm}
                  disabled={crmBusy}
                >
                  {labels.crm.confirmDisconnect}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setCrmConfirmDisconnect(false)}
                  disabled={crmBusy}
                >
                  {labels.crm.cancel}
                </Button>
              </div>
            </div>
          ) : null}

          {crmSecretOnce ? (
            <div className="space-y-1.5 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
              <p className="font-semibold text-emerald-900">
                {labels.crm.secretOnceTitle}
              </p>
              <p className="text-emerald-800">{labels.crm.secretOnceHint}</p>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={crmSecretOnce}
                  className="min-w-0 flex-1 bg-white font-mono text-xs"
                />
                <CopyButton
                  value={crmSecretOnce}
                  copyLabel={labels.copy}
                  copiedLabel={labels.copied}
                />
              </div>
            </div>
          ) : null}

          {crmMsg ? (
            <p className={`text-xs ${crmMsg.ok ? "text-emerald-700" : "text-rose-700"}`}>
              {crmMsg.text}
            </p>
          ) : null}

          <div className="space-y-2 border-t border-slate-200 pt-3">
            <h3 className="text-xs font-semibold text-slate-700">
              {labels.crm.recentTitle}
            </h3>
            {initial.crm.recentDeliveries.length === 0 ? (
              <p className="text-xs text-slate-500">{labels.crm.recentEmpty}</p>
            ) : (
              <ul className="space-y-2">
                {initial.crm.recentDeliveries.map((d) => (
                  <li
                    key={d.id}
                    className="rounded-md border border-slate-100 bg-slate-50 px-2.5 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">
                        {d.orderNumber !== null
                          ? labels.crm.orderPrefix.replace(
                              "{number}",
                              String(d.orderNumber),
                            )
                          : labels.crm.testOrderLabel}
                      </span>
                      <div className="flex items-center gap-2">
                        <StatusBadge
                          label={d.status}
                          tone={capiStatusTone(d.status)}
                        />
                        <span className="text-slate-500">
                          {formattedDates.crmDates[d.id] ?? d.createdAt}
                        </span>
                      </div>
                    </div>
                    {d.statusText ? (
                      <p className="mt-1 break-words text-slate-600">
                        {d.statusText}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
