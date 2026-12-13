"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  disconnectTelegramGroupAction,
  regenerateTelegramCodeAction,
  sendTelegramTestAction,
} from "@/lib/admin/actions";

export interface SellerTelegramLabels {
  title: string;
  connectedBadge: string;
  notConnectedBadge: string;
  stepsTitle: string;
  step1: string;
  step2: string;
  copyCommand: string;
  copied: string;
  startgroupButton: string;
  regenerateButton: string;
  regenerateConfirm: string;
  regeneratedMessage: string;
  disconnectButton: string;
  disconnectWarning: string;
  disconnectActiveWarning: string;
  disconnectConfirm: string;
  disconnectedMessage: string;
  testButton: string;
  testingButton: string;
  testQueuedMessage: string;
  refreshButton: string;
  confirmYes: string;
  confirmCancel: string;
}

export function SellerTelegramCard({
  workspaceId,
  sellerSlug,
  telegramChatId,
  initialConnectCode,
  botUsername,
  activeFunnelsCount,
  labels,
}: {
  workspaceId: string;
  sellerSlug: string;
  telegramChatId: string | null;
  initialConnectCode: string | null;
  botUsername: string | null;
  activeFunnelsCount: number;
  labels: SellerTelegramLabels;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [connectCode, setConnectCode] = useState(initialConnectCode);
  const [copied, setCopied] = useState(false);
  const [confirmMode, setConfirmMode] = useState<"none" | "regen" | "disconnect">("none");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const isConnected = Boolean(telegramChatId);
  const chatLast4 = telegramChatId ? telegramChatId.slice(-4) : "";
  const commandText = connectCode ? `/start ${connectCode}` : "";
  const startgroupUrl =
    botUsername && connectCode
      ? `https://t.me/${encodeURIComponent(botUsername)}?startgroup=${encodeURIComponent(connectCode)}`
      : null;

  async function handleCopy() {
    if (!commandText) return;
    try {
      await navigator.clipboard.writeText(commandText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function handleRegenerate() {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await regenerateTelegramCodeAction({
        workspaceId,
        sellerSlug,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setConnectCode(res.connectCode);
      setConfirmMode("none");
      setMessage(labels.regeneratedMessage);
      router.refresh();
    });
  }

  function handleDisconnect() {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await disconnectTelegramGroupAction({
        workspaceId,
        sellerSlug,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setConnectCode(res.connectCode);
      setConfirmMode("none");
      setMessage(labels.disconnectedMessage);
      router.refresh();
    });
  }

  function handleSendTest() {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await sendTelegramTestAction({
        workspaceId,
        sellerSlug,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(labels.testQueuedMessage);
    });
  }

  return (
    <Card className="bg-white">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{labels.title}</CardTitle>
        <div className="flex items-center gap-2">
          <span
            className={
              isConnected
                ? "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800"
                : "rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800"
            }
          >
            {isConnected
              ? labels.connectedBadge.replace("{last4}", chatLast4)
              : labels.notConnectedBadge}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => router.refresh()}
          >
            {labels.refreshButton}
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-3 text-sm">
        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          >
            {error}
          </div>
        ) : null}

        {message ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {message}
          </div>
        ) : null}

        {isConnected ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isPending}
                onClick={handleSendTest}
              >
                {isPending ? labels.testingButton : labels.testButton}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isPending}
                onClick={() =>
                  setConfirmMode(confirmMode === "disconnect" ? "none" : "disconnect")
                }
              >
                {labels.disconnectButton}
              </Button>
            </div>

            {confirmMode === "disconnect" ? (
              <div className="space-y-2 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-900">
                <p className="font-semibold">{labels.disconnectWarning}</p>
                {activeFunnelsCount > 0 ? (
                  <p className="font-medium text-red-700">
                    {labels.disconnectActiveWarning.replace(
                      "{count}",
                      String(activeFunnelsCount),
                    )}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={isPending}
                    onClick={handleDisconnect}
                  >
                    {labels.disconnectConfirm}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => setConfirmMode("none")}
                  >
                    {labels.confirmCancel}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <div className="font-semibold text-slate-900">{labels.stepsTitle}</div>
              <p className="mt-1">{labels.step1}</p>
              <p className="mt-1">{labels.step2}</p>
              {commandText ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <code className="rounded border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs text-slate-900">
                    {commandText}
                  </code>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={handleCopy}
                  >
                    {copied ? labels.copied : labels.copyCommand}
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {startgroupUrl ? (
                <a
                  href={startgroupUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  {labels.startgroupButton} ↗
                </a>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isPending}
                onClick={() =>
                  setConfirmMode(confirmMode === "regen" ? "none" : "regen")
                }
              >
                {labels.regenerateButton}
              </Button>
            </div>

            {confirmMode === "regen" ? (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <p>{labels.regenerateConfirm}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="xs"
                    disabled={isPending}
                    onClick={handleRegenerate}
                  >
                    {labels.confirmYes}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => setConfirmMode("none")}
                  >
                    {labels.confirmCancel}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
