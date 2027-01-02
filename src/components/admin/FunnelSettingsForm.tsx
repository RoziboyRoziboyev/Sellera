"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createFunnelAction, updateFunnelSettingsAction } from "@/lib/admin/actions";
import type { FunnelStatus } from "@/lib/admin/validation";

export interface OfferDraft {
  key: string;
  title: string;
  quantity: string;
  priceSoum: string;
  badge: string;
  isDefault: boolean;
}

export interface WorkspaceChoice {
  id: string;
  name: string;
  slug: string;
  atmosConnected: boolean;
}

export interface FunnelSettingsLabels {
  sellerLabel: string;
  selectSeller: string;
  productSection: string;
  productNameLabel: string;
  mxikLabel: string;
  mxikHint: string;
  funnelSection: string;
  slugLabel: string;
  slugHint: string;
  slugLockedHint: string;
  priceLabel: string;
  oldPriceLabel: string;
  deliveryFeeLabel: string;
  abandonAfterSecLabel: string;
  abandonAfterSecHint: string;
  offersTitle: string;
  addOffer: string;
  offerTitleLabel: string;
  offerQtyLabel: string;
  offerPriceLabel: string;
  offerBadgeLabel: string;
  offerDefaultLabel: string;
  moveUp: string;
  moveDown: string;
  removeOffer: string;
  paymentSection: string;
  codEnabledLabel: string;
  atmosEnabledLabel: string;
  atmosNotConnected: string;
  prepayEnabledLabel: string;
  prepayAmountLabel: string;
  onlineIncentiveLabel: string;
  saveButton: string;
  savingButton: string;
  savedMessage: string;
  createButton: string;
  creatingButton: string;
  confirmOpenOrdersTitle: string;
  confirmOpenOrdersButton: string;
  cancelButton: string;
}

export interface InitialFunnelSettingsValues {
  workspaceId: string;
  sellerSlug: string;
  funnelId?: string;
  funnelStatus?: FunnelStatus;
  expectedUpdatedAt?: string;
  productName: string;
  mxikCode: string;
  slug: string;
  priceSoum: string;
  oldPriceSoum: string;
  deliveryFeeSoum: string;
  abandonAfterSec: string;
  codEnabled: boolean;
  atmosEnabled: boolean;
  prepayEnabled: boolean;
  prepayAmountSoum: string;
  onlineIncentivePercent: string;
  offers: OfferDraft[];
}

function moveItem<T>(arr: T[], from: number, to: number): T[] {
  if (to < 0 || to >= arr.length) return arr;
  const copy = [...arr];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

export function FunnelSettingsForm({
  mode,
  workspaces,
  initial,
  labels,
}: {
  mode: "create" | "edit";
  workspaces: WorkspaceChoice[];
  initial: InitialFunnelSettingsValues;
  labels: FunnelSettingsLabels;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [workspaceId, setWorkspaceId] = useState(initial.workspaceId);
  const baseUpdatedAt = initial.expectedUpdatedAt ?? "";
  const [updatedAtOverride, setUpdatedAtOverride] = useState<{
    base: string;
    current: string;
  } | null>(null);
  const expectedUpdatedAt =
    updatedAtOverride && updatedAtOverride.base === baseUpdatedAt
      ? updatedAtOverride.current
      : baseUpdatedAt;
  const [productName, setProductName] = useState(initial.productName);
  const [mxikCode, setMxikCode] = useState(initial.mxikCode);
  const [slug, setSlug] = useState(initial.slug);
  const [priceSoum, setPriceSoum] = useState(initial.priceSoum);
  const [oldPriceSoum, setOldPriceSoum] = useState(initial.oldPriceSoum);
  const [deliveryFeeSoum, setDeliveryFeeSoum] = useState(initial.deliveryFeeSoum);
  const [abandonAfterSec, setAbandonAfterSec] = useState(initial.abandonAfterSec);
  const [codEnabled, setCodEnabled] = useState(initial.codEnabled);
  const [atmosEnabled, setAtmosEnabled] = useState(initial.atmosEnabled);
  const [prepayEnabled, setPrepayEnabled] = useState(initial.prepayEnabled);
  const [prepayAmountSoum, setPrepayAmountSoum] = useState(
    initial.prepayAmountSoum,
  );
  const [onlineIncentivePercent, setOnlineIncentivePercent] = useState(
    initial.onlineIncentivePercent,
  );
  const [offers, setOffers] = useState<OfferDraft[]>(initial.offers);

  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const offersError = Object.entries(fieldErrors).find(([key]) => key.split(".")[0] === "offers")?.[1];
  const [confirmWarnings, setConfirmWarnings] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);

  const currentWorkspace =
    workspaces.find((w) => w.id === workspaceId) ?? workspaces[0];
  const atmosConnected = currentWorkspace?.atmosConnected ?? false;
  const slugLocked = mode === "edit" && initial.funnelStatus !== "draft";

  function addOffer() {
    const usedQty = new Set(offers.map((o) => Number(o.quantity) || 0));
    let nextQty = offers.length + 1;
    while (usedQty.has(nextQty)) nextQty += 1;

    setOffers((prev) => [
      ...prev,
      {
        key: `offer-${Date.now()}-${nextQty}`,
        title: `${nextQty} dona`,
        quantity: String(nextQty),
        priceSoum: priceSoum || "",
        badge: "",
        isDefault: prev.length === 0,
      },
    ]);
  }

  function removeOffer(index: number) {
    if (offers.length <= 1) return;
    setOffers((prev) => {
      const next = prev.filter((_, idx) => idx !== index);
      if (!next.some((o) => o.isDefault) && next.length > 0) {
        next[0] = { ...next[0], isDefault: true };
      }
      return next;
    });
  }

  function setDefaultOffer(index: number) {
    setOffers((prev) =>
      prev.map((o, idx) => ({ ...o, isDefault: idx === index })),
    );
  }

  function updateOfferField(
    index: number,
    patch: Partial<OfferDraft>,
  ) {
    setOffers((prev) =>
      prev.map((o, idx) => (idx === index ? { ...o, ...patch } : o)),
    );
  }

  function submitForm(confirmOpenPriceChange: boolean) {
    setError(null);
    setFieldErrors({});
    setSaved(false);
    setConfirmWarnings(null);

    const parsedOffers = offers.map((o) => ({
      title: o.title,
      quantity: Number(o.quantity),
      priceSoum: Number(o.priceSoum),
      badge: o.badge,
      isDefault: o.isDefault,
    }));

    const payload = {
      productName,
      mxikCode,
      slug,
      priceSoum: Number(priceSoum),
      oldPriceSoum: oldPriceSoum.trim() ? Number(oldPriceSoum) : null,
      deliveryFeeSoum: deliveryFeeSoum.trim() ? Number(deliveryFeeSoum) : 0,
      abandonAfterSec: abandonAfterSec.trim() ? Number(abandonAfterSec) : 180,
      codEnabled,
      atmosEnabled: atmosConnected ? atmosEnabled : false,
      prepayEnabled,
      prepayAmountSoum: prepayAmountSoum.trim() ? Number(prepayAmountSoum) : 0,
      onlineIncentivePercent: onlineIncentivePercent.trim()
        ? Number(onlineIncentivePercent)
        : 0,
      offers: parsedOffers,
    };

    startTransition(async () => {
      if (mode === "create") {
        const ws = currentWorkspace;
        if (!ws) {
          setError(labels.selectSeller);
          return;
        }
        const res = await createFunnelAction({
          workspaceId: ws.id,
          sellerSlug: ws.slug,
          settings: payload,
        });
        if (!res.ok) {
          setError(res.error);
          if (res.fieldErrors) setFieldErrors(res.fieldErrors);
          return;
        }
        router.push(`/admin/funnels/${encodeURIComponent(res.slug)}/settings`);
        return;
      }

      if (!initial.funnelId) return;
      const res = await updateFunnelSettingsAction({
        workspaceId: initial.workspaceId,
        funnelId: initial.funnelId,
        sellerSlug: initial.sellerSlug,
        expectedUpdatedAt,
        settings: payload,
        confirmOpenPriceChange,
      });

      if (!res.ok) {
        if (res.code === "CONFIRM_OPEN_ORDERS" && res.warnings) {
          setConfirmWarnings(res.warnings);
          return;
        }
        setError(res.error);
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        return;
      }

      setUpdatedAtOverride({ base: baseUpdatedAt, current: res.updatedAt });
      setSaved(true);
      if (res.newSlug !== res.oldSlug) {
        router.replace(`/admin/funnels/${encodeURIComponent(res.newSlug)}/settings`);
      } else {
        router.refresh();
      }
    });
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitForm(false);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      ) : null}

      {confirmWarnings ? (
        <div
          role="alertdialog"
          className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
        >
          <div className="font-semibold">{labels.confirmOpenOrdersTitle}</div>
          <ul className="list-disc space-y-1 pl-4 text-xs">
            {confirmWarnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              disabled={isPending}
              onClick={() => submitForm(true)}
            >
              {labels.confirmOpenOrdersButton}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={isPending}
              onClick={() => setConfirmWarnings(null)}
            >
              {labels.cancelButton}
            </Button>
          </div>
        </div>
      ) : null}

      {saved ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {labels.savedMessage}
        </div>
      ) : null}

      {mode === "create" ? (
        <div className="space-y-1.5 rounded-xl border border-slate-200 bg-white p-4">
          <Label htmlFor="funnel-workspace">{labels.sellerLabel}</Label>
          <select
            id="funnel-workspace"
            value={workspaceId}
            onChange={(e) => {
              const nextId = e.target.value;
              setWorkspaceId(nextId);
              const nextWs = workspaces.find((w) => w.id === nextId);
              if (!nextWs?.atmosConnected) setAtmosEnabled(false);
            }}
            className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
          >
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.slug})
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          {labels.productSection}
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="product-name">{labels.productNameLabel}</Label>
            <Input
              id="product-name"
              name="productName"
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              required
              minLength={2}
              maxLength={120}
            />
            {fieldErrors.productName ? (
              <p className="text-xs text-red-600">{fieldErrors.productName}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="mxik-code">{labels.mxikLabel}</Label>
            <Input
              id="mxik-code"
              name="mxikCode"
              value={mxikCode}
              onChange={(e) => setMxikCode(e.target.value)}
              placeholder="12345678001000000"
              className="font-mono"
            />
            <p className="text-xs text-slate-500">{labels.mxikHint}</p>
            {fieldErrors.mxikCode ? (
              <p className="text-xs text-red-600">{fieldErrors.mxikCode}</p>
            ) : null}
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          {labels.funnelSection}
        </h2>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="funnel-slug">{labels.slugLabel}</Label>
            <Input
              id="funnel-slug"
              name="slug"
              value={slug}
              disabled={slugLocked}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              required
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
              className="font-mono"
            />
            <p className="text-xs text-slate-500">
              {slugLocked ? labels.slugLockedHint : labels.slugHint}
            </p>
            {fieldErrors.slug ? (
              <p className="text-xs text-red-600">{fieldErrors.slug}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="abandon-after-sec">{labels.abandonAfterSecLabel}</Label>
            <Input
              id="abandon-after-sec"
              name="abandonAfterSec"
              type="number"
              min={60}
              max={3600}
              step={1}
              value={abandonAfterSec}
              onChange={(e) => setAbandonAfterSec(e.target.value)}
              required
            />
            <p className="text-xs text-slate-500">{labels.abandonAfterSecHint}</p>
            {fieldErrors.abandonAfterSec ? (
              <p className="text-xs text-red-600">{fieldErrors.abandonAfterSec}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="price-soum">{labels.priceLabel}</Label>
            <Input
              id="price-soum"
              name="priceSoum"
              type="number"
              min={1}
              step={1}
              value={priceSoum}
              onChange={(e) => setPriceSoum(e.target.value)}
              required
            />
            {fieldErrors.priceSoum ? (
              <p className="text-xs text-red-600">{fieldErrors.priceSoum}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="old-price-soum">{labels.oldPriceLabel}</Label>
            <Input
              id="old-price-soum"
              name="oldPriceSoum"
              type="number"
              min={1}
              step={1}
              value={oldPriceSoum}
              onChange={(e) => setOldPriceSoum(e.target.value)}
            />
            {fieldErrors.oldPriceSoum ? (
              <p className="text-xs text-red-600">{fieldErrors.oldPriceSoum}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="delivery-fee-soum">{labels.deliveryFeeLabel}</Label>
            <Input
              id="delivery-fee-soum"
              name="deliveryFeeSoum"
              type="number"
              min={0}
              step={1}
              value={deliveryFeeSoum}
              onChange={(e) => setDeliveryFeeSoum(e.target.value)}
            />
            {fieldErrors.deliveryFeeSoum ? (
              <p className="text-xs text-red-600">{fieldErrors.deliveryFeeSoum}</p>
            ) : null}
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {labels.offersTitle}
          </h2>
          <Button type="button" size="sm" variant="outline" onClick={addOffer}>
            {labels.addOffer}
          </Button>
        </div>

        {offersError ? (
          <p className="text-xs text-red-600">{offersError}</p>
        ) : null}

        <div className="space-y-3">
          {offers.map((offer, idx) => (
            <div
              key={offer.key}
              className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label className="text-xs">{labels.offerTitleLabel}</Label>
                  <Input
                    value={offer.title}
                    onChange={(e) =>
                      updateOfferField(idx, { title: e.target.value })
                    }
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">{labels.offerQtyLabel}</Label>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={offer.quantity}
                    onChange={(e) =>
                      updateOfferField(idx, { quantity: e.target.value })
                    }
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">{labels.offerPriceLabel}</Label>
                  <Input
                    type="number"
                    min={1}
                    value={offer.priceSoum}
                    onChange={(e) =>
                      updateOfferField(idx, { priceSoum: e.target.value })
                    }
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">{labels.offerBadgeLabel}</Label>
                  <Input
                    value={offer.badge}
                    onChange={(e) =>
                      updateOfferField(idx, { badge: e.target.value })
                    }
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="radio"
                    name="default-offer"
                    checked={offer.isDefault}
                    onChange={() => setDefaultOffer(idx)}
                  />
                  {labels.offerDefaultLabel}
                </label>

                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={idx === 0}
                    onClick={() => setOffers((prev) => moveItem(prev, idx, idx - 1))}
                  >
                    {labels.moveUp}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={idx === offers.length - 1}
                    onClick={() => setOffers((prev) => moveItem(prev, idx, idx + 1))}
                  >
                    {labels.moveDown}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={offers.length <= 1}
                    onClick={() => removeOffer(idx)}
                  >
                    {labels.removeOffer}
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          {labels.paymentSection}
        </h2>

        <div className="space-y-2.5 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={codEnabled}
              onChange={(e) => setCodEnabled(e.target.checked)}
            />
            <span>{labels.codEnabledLabel}</span>
          </label>
          {fieldErrors.codEnabled ? (
            <p className="text-xs text-red-600">{fieldErrors.codEnabled}</p>
          ) : null}

          <div className="space-y-1">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={atmosConnected ? atmosEnabled : false}
                disabled={!atmosConnected}
                onChange={(e) => setAtmosEnabled(e.target.checked)}
              />
              <span className={!atmosConnected ? "text-slate-400" : ""}>
                {labels.atmosEnabledLabel}
              </span>
            </label>
            {!atmosConnected ? (
              <p className="text-xs text-amber-700">{labels.atmosNotConnected}</p>
            ) : null}
            {fieldErrors.atmosEnabled ? (
              <p className="text-xs text-red-600">{fieldErrors.atmosEnabled}</p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={prepayEnabled}
                  onChange={(e) => setPrepayEnabled(e.target.checked)}
                />
                <span>{labels.prepayEnabledLabel}</span>
              </label>
              <Label htmlFor="prepay-amount-soum" className="text-xs">
                {labels.prepayAmountLabel}
              </Label>
              <Input
                id="prepay-amount-soum"
                type="number"
                min={0}
                step={1}
                disabled={!prepayEnabled}
                value={prepayAmountSoum}
                onChange={(e) => setPrepayAmountSoum(e.target.value)}
              />
              {fieldErrors.prepayAmountSoum ? (
                <p className="text-xs text-red-600">{fieldErrors.prepayAmountSoum}</p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="online-incentive-pct" className="text-xs">
                {labels.onlineIncentiveLabel}
              </Label>
              <Input
                id="online-incentive-pct"
                type="number"
                min={0}
                max={50}
                step={1}
                value={onlineIncentivePercent}
                onChange={(e) => setOnlineIncentivePercent(e.target.value)}
              />
              {fieldErrors.onlineIncentivePercent ? (
                <p className="text-xs text-red-600">
                  {fieldErrors.onlineIncentivePercent}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <Button type="submit" disabled={isPending}>
        {isPending
          ? mode === "create"
            ? labels.creatingButton
            : labels.savingButton
          : mode === "create"
            ? labels.createButton
            : labels.saveButton}
      </Button>
    </form>
  );
}
