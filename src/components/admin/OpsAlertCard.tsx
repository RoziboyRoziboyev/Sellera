"use client";

import { useState, useTransition } from "react";
import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { generateOpsConnectCodeAction } from "@/lib/admin/actions";

export interface OpsAlertCardLabels {
  title: string;
  description: string;
  connectedBadge: string;
  notConnectedBadge: string;
  generateButton: string;
  generatingButton: string;
  codeTitle: string;
  codeHint: string;
  copyCommand: string;
  copied: string;
  startgroupButton: string;
}

export function OpsAlertCard({
  opsConnected,
  labels,
}: {
  opsConnected: boolean;
  labels: OpsAlertCardLabels;
}) {
  const [isPending, startTransition] = useTransition();
  const [issued, setIssued] = useState<{
    code: string;
    startgroupUrl: string | null;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onGenerate() {
    setError(null);
    setCopied(false);
    startTransition(async () => {
      const res = await generateOpsConnectCodeAction();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setIssued({ code: res.code, startgroupUrl: res.startgroupUrl });
    });
  }

  async function onCopy() {
    if (!issued) return;
    await navigator.clipboard.writeText(`/start ops_${issued.code}`);
    setCopied(true);
  }

  return (
    <Card className="bg-white">
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <div>
          <CardTitle className="text-base">{labels.title}</CardTitle>
          <p className="mt-1 text-xs text-slate-500">{labels.description}</p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${
            opsConnected
              ? "bg-emerald-100 text-emerald-800"
              : "bg-amber-100 text-amber-800"
          }`}
        >
          {opsConnected ? labels.connectedBadge : labels.notConnectedBadge}
        </span>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isPending}
          onClick={onGenerate}
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
          {isPending ? labels.generatingButton : labels.generateButton}
        </Button>

        {issued && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
            <p className="text-xs font-medium text-slate-700">
              {labels.codeTitle}
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900">
                /start ops_{issued.code}
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onCopy}
              >
                {copied ? (
                  <>
                    <Check className="mr-1 h-3.5 w-3.5" />
                    {labels.copied}
                  </>
                ) : (
                  <>
                    <Copy className="mr-1 h-3.5 w-3.5" />
                    {labels.copyCommand}
                  </>
                )}
              </Button>
            </div>
            <p className="text-xs text-slate-500">{labels.codeHint}</p>
            {issued.startgroupUrl && (
              <a
                href={issued.startgroupUrl}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
              >
                {labels.startgroupButton}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
