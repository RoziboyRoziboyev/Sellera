"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDistrictsForRegion, UZ_REGIONS } from "@/config/regions";
import { updateOrderAddressAction } from "@/lib/admin/actions";

export interface OrderAddressCardLabels {
  title: string;
  missingBadge: string;
  editButton: string;
  regionLabel: string;
  regionPlaceholder: string;
  districtLabel: string;
  districtPlaceholder: string;
  addressLabel: string;
  addressPlaceholder: string;
  commentLabel: string;
  commentPlaceholder: string;
  legacyValueHint: string;
  saveButton: string;
  savingButton: string;
  cancelButton: string;
  savedMessage: string;
  unchangedMessage: string;
  networkError: string;
}

export interface OrderAddressSaveInput {
  workspaceId: string;
  orderId: string;
  orderNumber: number;
  region: string;
  district: string;
  address?: string | null;
  comment?: string | null;
  expectedUpdatedAt: string;
}

export type OrderAddressSaveResult =
  | { ok: true; changed: boolean }
  | { ok: false; error: string };

interface OrderAddressCardProps {
  workspaceId: string;
  orderId: string;
  orderNumber: number;
  stage: string;
  fulfillmentStatus: string;
  erased: boolean;
  updatedAt: string;
  region: string | null;
  district: string | null;
  address: string | null;
  comment: string | null;
  labels: OrderAddressCardLabels;
  hasOpenPochtaShipment?: boolean;
  openPochtaShipmentHint?: string;
  onSave?: (input: OrderAddressSaveInput) => Promise<OrderAddressSaveResult>;
}

function isKnownRegion(region: string | null): boolean {
  if (!region) return false;
  return UZ_REGIONS.some((r) => r.name === region);
}

function isKnownDistrict(region: string | null, district: string | null): boolean {
  if (!region || !district) return false;
  return getDistrictsForRegion(region).includes(district);
}

function formatLegacyHint(template: string, value: string): string {
  return template.replace("{value}", value);
}

export function OrderAddressCard({
  workspaceId,
  orderId,
  orderNumber,
  stage,
  fulfillmentStatus,
  erased,
  updatedAt,
  region,
  district,
  address,
  comment,
  labels,
  hasOpenPochtaShipment = false,
  openPochtaShipmentHint,
  onSave,
}: OrderAddressCardProps) {
  const router = useRouter();
  const canEdit =
    stage === "placed" &&
    (fulfillmentStatus === "new" || fulfillmentStatus === "confirmed") &&
    !erased &&
    !hasOpenPochtaShipment;

  const isMissing =
    canEdit && (!region?.trim() || !district?.trim());

  const initialRegionKnown = isKnownRegion(region);
  const initialDistrictKnown =
    initialRegionKnown && isKnownDistrict(region, district);

  const [editing, setEditing] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState(
    initialRegionKnown && region ? region : "",
  );
  const [selectedDistrict, setSelectedDistrict] = useState(
    initialDistrictKnown && district ? district : "",
  );
  const [streetAddress, setStreetAddress] = useState(address ?? "");
  const [orderComment, setOrderComment] = useState(comment ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const districts = selectedRegion ? getDistrictsForRegion(selectedRegion) : [];

  function openEdit() {
    setError(null);
    setMessage(null);
    setSelectedRegion(initialRegionKnown && region ? region : "");
    setSelectedDistrict(initialDistrictKnown && district ? district : "");
    setStreetAddress(address ?? "");
    setOrderComment(comment ?? "");
    setEditing(true);
  }

  function handleRegionChange(nextRegion: string) {
    setSelectedRegion(nextRegion);
    setSelectedDistrict("");
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const saveFn = onSave ?? updateOrderAddressAction;
      const res = await saveFn({
        workspaceId,
        orderId,
        orderNumber,
        region: selectedRegion,
        district: selectedDistrict,
        address: streetAddress.trim() ? streetAddress.trim() : null,
        comment: orderComment.trim() ? orderComment.trim() : null,
        expectedUpdatedAt: updatedAt,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setEditing(false);
      setMessage(res.changed ? labels.savedMessage : labels.unchangedMessage);
      if (res.changed) {
        router.refresh();
      }
    } catch {
      setError(labels.networkError);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="mt-4 bg-white">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="text-base">{labels.title}</CardTitle>
          {isMissing ? (
            <span className="inline-flex items-center rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
              {labels.missingBadge}
            </span>
          ) : null}
        </div>
        {canEdit && !editing ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={openEdit}
          >
            {labels.editButton}
          </Button>
        ) : null}
      </CardHeader>

      <CardContent>
        {hasOpenPochtaShipment && openPochtaShipmentHint ? (
          <p className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {openPochtaShipmentHint}
          </p>
        ) : null}
        {!editing ? (
          <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
              <span className="text-xs text-slate-500">
                {labels.regionLabel}
              </span>
              <span className="font-medium text-slate-900">
                {region?.trim() ? region : "—"}
              </span>
            </div>
            <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
              <span className="text-xs text-slate-500">
                {labels.districtLabel}
              </span>
              <span className="font-medium text-slate-900">
                {district?.trim() ? district : "—"}
              </span>
            </div>
            <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
              <span className="text-xs text-slate-500">
                {labels.addressLabel}
              </span>
              <span className="text-slate-900">
                {address?.trim() ? address : "—"}
              </span>
            </div>
            <div className="flex justify-between gap-2 sm:flex-col sm:justify-start sm:gap-0.5">
              <span className="text-xs text-slate-500">
                {labels.commentLabel}
              </span>
              <span className="text-slate-900">
                {comment?.trim() ? comment : "—"}
              </span>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="order-address-region"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  {labels.regionLabel}
                </label>
                <select
                  id="order-address-region"
                  name="region"
                  required
                  value={selectedRegion}
                  disabled={pending}
                  onChange={(e) => handleRegionChange(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
                >
                  <option value="">{labels.regionPlaceholder}</option>
                  {UZ_REGIONS.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {region?.trim() && !initialRegionKnown ? (
                  <p className="mt-1 text-xs text-amber-700">
                    {formatLegacyHint(labels.legacyValueHint, region)}
                  </p>
                ) : null}
              </div>

              <div>
                <label
                  htmlFor="order-address-district"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  {labels.districtLabel}
                </label>
                <select
                  id="order-address-district"
                  name="district"
                  required
                  value={selectedDistrict}
                  disabled={pending || !selectedRegion}
                  onChange={(e) => {
                    setSelectedDistrict(e.target.value);
                    setError(null);
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm disabled:bg-slate-50"
                >
                  <option value="">{labels.districtPlaceholder}</option>
                  {districts.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                {district?.trim() && !initialDistrictKnown ? (
                  <p className="mt-1 text-xs text-amber-700">
                    {formatLegacyHint(labels.legacyValueHint, district)}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="order-address-street"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  {labels.addressLabel}
                </label>
                <input
                  id="order-address-street"
                  name="address"
                  type="text"
                  maxLength={500}
                  disabled={pending}
                  value={streetAddress}
                  onChange={(e) => setStreetAddress(e.target.value)}
                  placeholder={labels.addressPlaceholder}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="order-address-comment"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  {labels.commentLabel}
                </label>
                <input
                  id="order-address-comment"
                  name="comment"
                  type="text"
                  maxLength={500}
                  disabled={pending}
                  value={orderComment}
                  onChange={(e) => setOrderComment(e.target.value)}
                  placeholder={labels.commentPlaceholder}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="submit" size="sm" disabled={pending}>
                {pending ? labels.savingButton : labels.saveButton}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
              >
                {labels.cancelButton}
              </Button>
            </div>
          </form>
        )}

        {error ? (
          <p className="mt-2 text-xs font-medium text-red-700" role="alert">
            {error}
          </p>
        ) : null}
        {message ? (
          <p className="mt-2 text-xs font-medium text-emerald-700">{message}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
