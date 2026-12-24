"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MutationFailure } from "@/lib/integrations/mutation-types";
import {
  disconnectSellerFormSourceAction,
  saveSellerFormSourceAction,
} from "@/lib/seller/actions";

type LabelKey =
  | "title" | "hint" | "funnelLabel" | "funnelPlaceholder" | "inactiveSuffix" | "noFunnels"
  | "inactiveWarning" | "connect" | "save" | "rotate" | "saving" | "saved" | "rotateConfirm"
  | "disconnect" | "disconnectConfirm" | "yes" | "cancel" | "disconnected" | "urlTitle"
  | "urlHint" | "noLeads" | "failuresTitle" | "copy" | "copied" | "statusConnected"
  | "statusDisconnected" | "networkError";

export function LeadFormCard({
  connected,
  funnelId,
  funnels,
  lastLead,
  failures,
  labels,
}: {
  connected: boolean;
  funnelId: string | null;
  funnels: { id: string; title: string; active: boolean }[];
  lastLead: string | null;
  failures: { id: string; name: string; phone: string; reason: string; date: string }[];
  labels: Record<LabelKey, string>;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(funnelId ?? (funnels.length === 1 ? funnels[0].id : ""));
  const [url, setUrl] = useState<string | null>(null);
  const [asking, setAsking] = useState<"rotate" | "disconnect" | null>(null);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const current = funnels.find((f) => f.id === selected);

  async function run(
    task: () => Promise<({ ok: true; urlOnce?: string | null }) | MutationFailure>,
    doneText: string,
  ) {
    setPending(true);
    setMessage(null);
    try {
      const res = await task();
      if (!res.ok) {
        setMessage({ ok: false, text: res.error });
        return;
      }
      if (res.urlOnce !== undefined && res.urlOnce !== null) {
        setUrl(res.urlOnce);
        setCopied(false);
      }
      setMessage({ ok: true, text: doneText });
      router.refresh();
    } catch {
      setMessage({ ok: false, text: labels.networkError });
    } finally {
      setPending(false);
      setAsking(null);
    }
  }

  const save = (rotate: boolean) =>
    run(() => saveSellerFormSourceAction({ funnelId: selected, rotate }), labels.saved);

  const disconnect = () =>
    run(async () => {
      const res = await disconnectSellerFormSourceAction();
      if (res.ok) setUrl(null);
      return res;
    }, labels.disconnected);

  async function copyUrl() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setMessage({ ok: false, text: labels.networkError });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-base">{labels.title}</CardTitle>
        <span
          className={`text-xs font-medium ${connected ? "text-emerald-700" : "text-slate-500"}`}
        >
          {connected ? labels.statusConnected : labels.statusDisconnected}
        </span>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-slate-600">{labels.hint}</p>

        {funnels.length === 0 ? (
          <p className="text-amber-800">{labels.noFunnels}</p>
        ) : (
          <>
            <label className="block text-slate-700">
              {labels.funnelLabel}
              <select
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
                className="mt-1 block h-10 w-full rounded-md border border-slate-300 bg-white px-3 text-base sm:text-sm"
              >
                <option value="">{labels.funnelPlaceholder}</option>
                {funnels.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.title}
                    {f.active ? "" : labels.inactiveSuffix}
                  </option>
                ))}
              </select>
            </label>
            {current && !current.active ? (
              <p className="text-amber-800">{labels.inactiveWarning}</p>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {connected ? (
                <>
                  <Button
                    type="button"
                    className="min-h-10"
                    disabled={pending || !selected || selected === funnelId}
                    onClick={() => save(false)}
                  >
                    {pending ? labels.saving : labels.save}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-10"
                    disabled={pending || !selected}
                    onClick={() => setAsking("rotate")}
                  >
                    {labels.rotate}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-10"
                    disabled={pending}
                    onClick={() => setAsking("disconnect")}
                  >
                    {labels.disconnect}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  className="min-h-10"
                  disabled={pending || !selected}
                  onClick={() => save(false)}
                >
                  {pending ? labels.saving : labels.connect}
                </Button>
              )}
            </div>
          </>
        )}

        {asking ? (
          <div className="rounded-md border border-slate-300 bg-slate-50 p-3">
            <p className="font-medium text-slate-900">
              {asking === "rotate" ? labels.rotateConfirm : labels.disconnectConfirm}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                className="min-h-10"
                disabled={pending}
                onClick={() => (asking === "rotate" ? save(true) : disconnect())}
              >
                {labels.yes}
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="min-h-10"
                disabled={pending}
                onClick={() => setAsking(null)}
              >
                {labels.cancel}
              </Button>
            </div>
          </div>
        ) : null}

        {url ? (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3">
            <p className="font-medium text-emerald-950">{labels.urlTitle}</p>
            <code className="mt-1 block text-xs break-all text-emerald-950">{url}</code>
            <p className="mt-2 text-xs text-emerald-900">{labels.urlHint}</p>
            <Button type="button" size="sm" className="mt-2 min-h-10" onClick={copyUrl}>
              {copied ? labels.copied : labels.copy}
            </Button>
          </div>
        ) : null}

        <p aria-live="polite" className="font-medium empty:hidden">
          {message ? (
            <span className={message.ok ? "text-emerald-700" : "text-red-700"}>{message.text}</span>
          ) : null}
        </p>

        {connected ? (
          <p className="text-xs text-slate-600">{lastLead ?? labels.noLeads}</p>
        ) : null}

        {failures.length > 0 ? (
          <div className="border-t border-slate-100 pt-3">
            <p className="font-medium text-slate-900">{labels.failuresTitle}</p>
            <ul className="mt-2 divide-y divide-slate-100">
              {failures.map((f) => (
                <li key={f.id} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 py-2">
                  <span className="break-all">
                    {f.name}, {f.phone}
                  </span>
                  <span className="text-xs text-slate-600">
                    {f.reason}, {f.date}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
