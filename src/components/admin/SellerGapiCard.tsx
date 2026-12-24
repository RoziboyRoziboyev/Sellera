"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  disconnectAdminGapiAction,
  refreshAdminGapiAgentAction,
  saveAdminGapiTokenAction,
  selectAdminGapiLineAction,
  startAdminGapiTestCallAction,
  updateAdminGapiSettingsAction,
} from "@/lib/admin/actions";
import type { GapiAdminSnapshot } from "@/lib/agent/service";

export interface SellerGapiCardLabels {
  title: string;
  adminTag: string;
  statusLabel: string;
  statusNotConnected: string;
  statusConnected: string;
  statusError: string;
  statusDisabled: string;
  errorInvalidToken: string;
  errorVoiceNotAvailable: string;
  errorAccessIdentify: string;
  errorLineSelection: string;
  errorLineNotFound: string;
  errorRemoteUnavailable: string;
  errorAgentNotFound: string;
  errorGeneric: string;
  tokenLabel: string;
  tokenPlaceholder: string;
  saveToken: string;
  savingToken: string;
  tokenSaved: string;
  lineTitle: string;
  lineLabel: string;
  linePlaceholder: string;
  lineNoReg: string;
  saveLine: string;
  savingLine: string;
  lineSaved: string;
  promptOutdated: string;
  refreshAgent: string;
  refreshingAgent: string;
  refreshedAgent: string;
  testTitle: string;
  testPhoneLabel: string;
  testPhonePlaceholder: string;
  testButton: string;
  testConfirmTitle: string;
  testConfirmBody: string;
  testConfirmYes: string;
  testConfirmCancel: string;
  testSending: string;
  testQueued: string;
  lastTestTitle: string;
  lastTestState: string;
  lastTestDuration: string;
  lastTestDecision: string;
  lastTestAddress: string;
  settingsTitle: string;
  autoAbandonedLabel: string;
  autoCodLabel: string;
  autoFormLabel: string;
  planLockedHint: string;
  testErrors: Record<string, string>;
  autoLockedHint: string;
  dailyLimitLabel: string;
  saveSettings: string;
  savingSettings: string;
  settingsSaved: string;
  statsTitle: string;
  statsCalls: string;
  statsMinutes: string;
  statsCharged: string;
  disconnectButton: string;
  disconnectConfirm: string;
  disconnectYes: string;
  disconnecting: string;
  disconnected: string;
  networkError: string;
  decisionLabels: Record<string, string>;
  stateLabels: Record<string, string>;
}

function resolveGapiErrorLabel(
  code: string | null,
  labels: SellerGapiCardLabels,
): string | null {
  if (!code) return null;
  if (code === "invalid_token") return labels.errorInvalidToken;
  if (code === "voice_not_available") return labels.errorVoiceNotAvailable;
  if (code === "access_identify_required") return labels.errorAccessIdentify;
  if (code === "line_selection_required") return labels.errorLineSelection;
  if (code === "line_not_found") return labels.errorLineNotFound;
  if (code === "agent_not_found") return labels.errorAgentNotFound;
  if (code === "remote_unavailable") return labels.errorRemoteUnavailable;
  return `${labels.errorGeneric} (${code})`;
}

export function SellerGapiCard({
  workspaceId,
  sellerSlug,
  snapshot,
  labels,
}: {
  workspaceId: string;
  sellerSlug: string;
  snapshot: GapiAdminSnapshot;
  labels: SellerGapiCardLabels;
}) {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [selectedLineId, setSelectedLineId] = useState(snapshot.lineId ?? "");
  const [testPhone, setTestPhone] = useState("");
  const [testConfirmOpen, setTestConfirmOpen] = useState(false);
  const [autoAbandoned, setAutoAbandoned] = useState(snapshot.autoAbandoned);
  const [autoCod, setAutoCod] = useState(snapshot.autoCod);
  const [autoForm, setAutoForm] = useState(snapshot.autoForm);
  const [dailyLimit, setDailyLimit] = useState(String(snapshot.dailyCallLimit));
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const isActive =
    snapshot.configured &&
    snapshot.status !== "not_connected" &&
    snapshot.status !== "disabled";
  const canEnableAuto =
    snapshot.planAllowed &&
    Boolean(snapshot.lastTestOkAt) &&
    !snapshot.promptOutdated;
  const statusText =
    snapshot.status === "connected"
      ? labels.statusConnected
      : snapshot.status === "error"
        ? labels.statusError
        : snapshot.status === "disabled"
          ? labels.statusDisabled
          : labels.statusNotConnected;
  const statusBadgeClass =
    snapshot.status === "connected"
      ? "bg-emerald-50 text-emerald-700"
      : snapshot.status === "error"
        ? "bg-rose-50 text-rose-700"
        : "bg-slate-100 text-slate-600";
  const errorBanner = resolveGapiErrorLabel(snapshot.lastError, labels);

  async function handleSaveToken(e: React.FormEvent) {
    e.preventDefault();
    setBusy("token");
    setMsg(null);
    try {
      const res = await saveAdminGapiTokenAction({
        workspaceId,
        sellerSlug,
        token,
      });
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setToken("");
      setAutoAbandoned(false);
      setAutoCod(false);
      setAutoForm(false);
      setMsg({ ok: true, text: labels.tokenSaved });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveLine() {
    setBusy("line");
    setMsg(null);
    try {
      const res = await selectAdminGapiLineAction({
        workspaceId,
        sellerSlug,
        lineId: selectedLineId,
      });
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setMsg({ ok: true, text: labels.lineSaved });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(null);
    }
  }

  async function handleRefreshAgent() {
    setBusy("refresh");
    setMsg(null);
    try {
      const res = await refreshAdminGapiAgentAction({
        workspaceId,
        sellerSlug,
      });
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setAutoAbandoned(false);
      setAutoCod(false);
      setAutoForm(false);
      setMsg({ ok: true, text: labels.refreshedAgent });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmTestCall() {
    setBusy("test");
    setMsg(null);
    try {
      const res = await startAdminGapiTestCallAction({
        workspaceId,
        sellerSlug,
        phone: testPhone,
      });
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setTestConfirmOpen(false);
      setTestPhone("");
      setMsg({ ok: true, text: labels.testQueued });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setBusy("settings");
    setMsg(null);
    const parsedLimit = Number.parseInt(dailyLimit, 10);
    try {
      const res = await updateAdminGapiSettingsAction({
        workspaceId,
        sellerSlug,
        autoAbandoned,
        autoCod,
        autoForm,
        dailyCallLimit: Number.isFinite(parsedLimit) ? parsedLimit : 30,
      });
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setAutoAbandoned(res.autoAbandoned);
      setAutoCod(res.autoCod);
      setAutoForm(res.autoForm);
      setDailyLimit(String(res.dailyCallLimit));
      setMsg({ ok: true, text: labels.settingsSaved });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnect() {
    setBusy("disconnect");
    setMsg(null);
    try {
      const res = await disconnectAdminGapiAction({
        workspaceId,
        sellerSlug,
      });
      if (!res.ok) {
        setMsg({ ok: false, text: res.error });
        return;
      }
      setDisconnectOpen(false);
      setAutoAbandoned(false);
      setAutoCod(false);
      setAutoForm(false);
      setMsg({ ok: true, text: labels.disconnected });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: labels.networkError });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      data-testid="seller-gapi-card"
      className="w-full max-w-full overflow-hidden rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-slate-900">
            {labels.title}
          </h2>
          <span
            className={`rounded px-2 py-0.5 text-xs font-medium ${statusBadgeClass}`}
          >
            {statusText}
          </span>
        </div>
        <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
          {labels.adminTag}
        </span>
      </div>

      {errorBanner ? (
        <p className="mt-3 break-words rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          {errorBanner}
        </p>
      ) : null}

      {isActive && snapshot.promptOutdated ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span className="min-w-0 break-words">{labels.promptOutdated}</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={handleRefreshAgent}
          >
            {busy === "refresh" ? labels.refreshingAgent : labels.refreshAgent}
          </Button>
        </div>
      ) : null}

      {/* Token (write-only) */}
      <form onSubmit={handleSaveToken} className="mt-4 space-y-2">
        <label
          htmlFor="gapi-token-input"
          className="block text-xs font-medium text-slate-700"
        >
          {labels.tokenLabel}
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="gapi-token-input"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={labels.tokenPlaceholder}
            className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
          />
          <Button
            type="submit"
            size="sm"
            disabled={busy !== null || !token.trim()}
            className="shrink-0"
          >
            {busy === "token" ? labels.savingToken : labels.saveToken}
          </Button>
        </div>
      </form>

      {/* Line selection */}
      {isActive && snapshot.availableLines.length > 0 ? (
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
          <h3 className="text-xs font-semibold text-slate-700">
            {labels.lineTitle}
          </h3>
          <div className="flex flex-col gap-2 sm:flex-row">
            <select
              aria-label={labels.lineLabel}
              value={selectedLineId}
              onChange={(e) => setSelectedLineId(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            >
              <option value="">{labels.linePlaceholder}</option>
              {snapshot.availableLines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.number} · {line.registration ?? labels.lineNoReg}
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || !selectedLineId}
              onClick={handleSaveLine}
              className="shrink-0"
            >
              {busy === "line" ? labels.savingLine : labels.saveLine}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Today stats */}
      {isActive ? (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <h3 className="text-xs font-semibold text-slate-700">
            {labels.statsTitle}
          </h3>
          <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
            <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-2">
              <div className="truncate text-slate-500">{labels.statsCalls}</div>
              <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
                {snapshot.todayStats.calls}
              </div>
            </div>
            <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-2">
              <div className="truncate text-slate-500">{labels.statsMinutes}</div>
              <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
                {snapshot.todayStats.durationMinutes}
              </div>
            </div>
            <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50 p-2">
              <div className="truncate text-slate-500">{labels.statsCharged}</div>
              <div className="mt-0.5 font-semibold tabular-nums text-slate-900">
                {snapshot.todayStats.chargedG}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Test call */}
      {isActive && snapshot.lineId && snapshot.agentId ? (
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
          <h3 className="text-xs font-semibold text-slate-700">
            {labels.testTitle}
          </h3>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="tel"
              aria-label={labels.testPhoneLabel}
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder={labels.testPhonePlaceholder}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || !testPhone.trim()}
              onClick={() => {
                setMsg(null);
                setTestConfirmOpen(true);
              }}
              className="shrink-0"
            >
              {labels.testButton}
            </Button>
          </div>

          {testConfirmOpen ? (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">{labels.testConfirmTitle}</p>
              <p className="break-words">{labels.testConfirmBody}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  disabled={busy !== null}
                  onClick={handleConfirmTestCall}
                >
                  {busy === "test" ? labels.testSending : labels.testConfirmYes}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => setTestConfirmOpen(false)}
                >
                  {labels.testConfirmCancel}
                </Button>
              </div>
            </div>
          ) : null}

          {snapshot.lastTestCall ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <div className="font-semibold text-slate-800">
                {labels.lastTestTitle}
              </div>
              <div className="mt-1 space-y-1">
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-slate-500">{labels.lastTestState}</span>
                  <span className="font-medium">
                    {labels.stateLabels[snapshot.lastTestCall.state] ??
                      snapshot.lastTestCall.state}
                  </span>
                </div>
                {snapshot.lastTestCall.errorCode ? (
                  <p className="break-words text-rose-700">
                    {labels.testErrors[snapshot.lastTestCall.errorCode] ??
                      snapshot.lastTestCall.errorCode}
                  </p>
                ) : null}
                {snapshot.lastTestCall.durationSeconds != null ? (
                  <div className="flex flex-wrap justify-between gap-1">
                    <span className="text-slate-500">
                      {labels.lastTestDuration}
                    </span>
                    <span className="tabular-nums">
                      {snapshot.lastTestCall.durationSeconds} s
                    </span>
                  </div>
                ) : null}
                {snapshot.lastTestCall.decision ? (
                  <div className="flex flex-wrap justify-between gap-1">
                    <span className="text-slate-500">
                      {labels.lastTestDecision}
                    </span>
                    <span className="font-medium">
                      {labels.decisionLabels[snapshot.lastTestCall.decision] ??
                        snapshot.lastTestCall.decision}
                    </span>
                  </div>
                ) : null}
                {snapshot.lastTestCall.heardAddress ? (
                  <div className="break-words pt-1">
                    <span className="text-slate-500">
                      {labels.lastTestAddress}:{" "}
                    </span>
                    <span>{snapshot.lastTestCall.heardAddress}</span>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Auto toggles & daily limit */}
      {isActive ? (
        <form
          onSubmit={handleSaveSettings}
          className="mt-4 space-y-3 border-t border-slate-100 pt-4 text-sm"
        >
          <h3 className="text-xs font-semibold text-slate-700">
            {labels.settingsTitle}
          </h3>
          {!canEnableAuto ? (
            <p className="break-words text-xs text-amber-800">
              {snapshot.planAllowed ? labels.autoLockedHint : labels.planLockedHint}
            </p>
          ) : null}
          <label className="flex items-start gap-2 text-xs text-slate-800">
            <input
              type="checkbox"
              checked={autoAbandoned}
              disabled={!canEnableAuto && !autoAbandoned}
              onChange={(e) => setAutoAbandoned(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
            />
            <span className="min-w-0 break-words">
              {labels.autoAbandonedLabel}
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs text-slate-800">
            <input
              type="checkbox"
              checked={autoCod}
              disabled={!canEnableAuto && !autoCod}
              onChange={(e) => setAutoCod(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
            />
            <span className="min-w-0 break-words">{labels.autoCodLabel}</span>
          </label>
          <label className="flex items-start gap-2 text-xs text-slate-800">
            <input
              type="checkbox"
              checked={autoForm}
              disabled={!canEnableAuto && !autoForm}
              onChange={(e) => setAutoForm(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300"
            />
            <span className="min-w-0 break-words">{labels.autoFormLabel}</span>
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="gapi-daily-limit"
              className="text-xs text-slate-600"
            >
              {labels.dailyLimitLabel}
            </label>
            <input
              id="gapi-daily-limit"
              type="number"
              min={1}
              max={200}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
              className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm tabular-nums focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={busy !== null}>
              {busy === "settings" ? labels.savingSettings : labels.saveSettings}
            </Button>
            {!disconnectOpen ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() => setDisconnectOpen(true)}
              >
                {labels.disconnectButton}
              </Button>
            ) : null}
          </div>
        </form>
      ) : null}

      {disconnectOpen ? (
        <div className="mt-3 space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
          <p className="break-words">{labels.disconnectConfirm}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy !== null}
              onClick={handleDisconnect}
            >
              {busy === "disconnect" ? labels.disconnecting : labels.disconnectYes}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null}
              onClick={() => setDisconnectOpen(false)}
            >
              {labels.testConfirmCancel}
            </Button>
          </div>
        </div>
      ) : null}

      {msg ? (
        <p
          className={`mt-3 break-words text-xs ${
            msg.ok ? "text-emerald-700" : "text-rose-700"
          }`}
        >
          {msg.text}
        </p>
      ) : null}
    </div>
  );
}
