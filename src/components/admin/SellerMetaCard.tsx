"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { saveSellerMetaAction } from "@/lib/admin/actions";

export interface SellerMetaLabels {
  title: string;
  pixelLabel: string;
  pixelPlaceholder: string;
  pixelHint: string;
  currencyLabel: string;
  currencyUnchanged: string;
  usdRateLabel: string;
  usdRatePlaceholder: string;
  tokenLabel: string;
  tokenStatusLabel: string;
  tokenSaved: string;
  tokenMissing: string;
  tokenPlaceholder: string;
  saveButton: string;
  savingButton: string;
  savedMessage: string;
}

export function SellerMetaCard({
  workspaceId,
  sellerSlug,
  initialPixelId,
  initialCurrency,
  initialUsdRateUzs,
  initialHasToken,
  labels,
}: {
  workspaceId: string;
  sellerSlug: string;
  initialPixelId: string | null;
  initialCurrency: "UZS" | "USD" | null;
  initialUsdRateUzs: number | null;
  initialHasToken: boolean;
  labels: SellerMetaLabels;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [pixelId, setPixelId] = useState(initialPixelId ?? "");
  const [currency, setCurrency] = useState<"" | "UZS" | "USD">(
    initialCurrency ?? "",
  );
  const [usdRateUzs, setUsdRateUzs] = useState(
    initialUsdRateUzs !== null ? String(initialUsdRateUzs) : "",
  );
  // Token qiymati brauzerga hech qachon uzatilmaydi; saqlash/xatodan keyin bo'shatiladi
  const [capiToken, setCapiToken] = useState("");
  const [hasToken, setHasToken] = useState(initialHasToken);

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setSaved(false);

    const tokenToSend = capiToken.trim();
    // 4-tuzatish: forma yuborilganda input darhol bo'shatiladi (xatodan keyin ham bo'sh qoladi)
    setCapiToken("");

    startTransition(async () => {
      const res = await saveSellerMetaAction({
        workspaceId,
        sellerSlug,
        meta: {
          pixelId: pixelId.trim(),
          currency: currency === "UZS" || currency === "USD" ? currency : undefined,
          usdRateUzs:
            currency === "USD" || usdRateUzs.trim() ? usdRateUzs.trim() : null,
          capiToken: tokenToSend,
        },
      });

      if (!res.ok) {
        setError(res.error);
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        return;
      }

      setHasToken(res.hasSecret);
      if (res.pixelId) setPixelId(res.pixelId);
      if (res.currency) setCurrency(res.currency);
      if (res.usdRateUzs !== null) setUsdRateUzs(String(res.usdRateUzs));
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <Card className="bg-white">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{labels.title}</CardTitle>
        <span
          className={
            hasToken
              ? "rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800"
              : "rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600"
          }
        >
          {labels.tokenStatusLabel}:{" "}
          {hasToken ? labels.tokenSaved : labels.tokenMissing}
        </span>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          {error ? (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {error}
            </div>
          ) : null}

          {saved ? (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              {labels.savedMessage}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="meta-pixel-id">{labels.pixelLabel}</Label>
              <Input
                id="meta-pixel-id"
                name="pixelId"
                value={pixelId}
                onChange={(e) => setPixelId(e.target.value)}
                placeholder={labels.pixelPlaceholder}
                className="font-mono"
              />
              <p className="text-xs text-slate-500">{labels.pixelHint}</p>
              {fieldErrors.pixelId ? (
                <p className="text-xs text-red-600">{fieldErrors.pixelId}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="meta-capi-token">{labels.tokenLabel}</Label>
              <Input
                id="meta-capi-token"
                name="capiToken"
                type="password"
                autoComplete="off"
                value={capiToken}
                onChange={(e) => setCapiToken(e.target.value)}
                placeholder={labels.tokenPlaceholder}
              />
              {fieldErrors.capiToken ? (
                <p className="text-xs text-red-600">{fieldErrors.capiToken}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="meta-currency">{labels.currencyLabel}</Label>
              <select
                id="meta-currency"
                name="currency"
                value={currency}
                onChange={(e) => {
                  const next = e.target.value as "" | "UZS" | "USD";
                  setCurrency(next);
                  if (next !== "USD") setUsdRateUzs("");
                }}
                className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="">{labels.currencyUnchanged}</option>
                <option value="UZS">UZS</option>
                <option value="USD">USD</option>
              </select>
              {fieldErrors.currency ? (
                <p className="text-xs text-red-600">{fieldErrors.currency}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="meta-usd-rate">{labels.usdRateLabel}</Label>
              <Input
                id="meta-usd-rate"
                name="usdRateUzs"
                type="number"
                min={1}
                step="any"
                disabled={currency !== "USD"}
                value={usdRateUzs}
                onChange={(e) => setUsdRateUzs(e.target.value)}
                placeholder={labels.usdRatePlaceholder}
              />
              {fieldErrors.usdRateUzs ? (
                <p className="text-xs text-red-600">{fieldErrors.usdRateUzs}</p>
              ) : null}
            </div>
          </div>

          <Button type="submit" disabled={isPending}>
            {isPending ? labels.savingButton : labels.saveButton}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
