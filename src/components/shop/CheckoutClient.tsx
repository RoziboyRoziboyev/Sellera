"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  MapPin,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getDistrictsForRegion, UZ_REGIONS } from "@/config/regions";
import { t } from "@/lib/i18n";
import { format as formatMoney, parseDbTiyin, toSoumNumber } from "@/lib/money";
import type {
  CheckoutOptionsResult,
  PaymentMethod,
} from "@/lib/orders/pricing";

interface CheckoutClientProps {
  slug: string;
  token: string;
  orderNumber: number;
  shopName: string;
  productName: string;
  offerTitle: string;
  quantity: number;
  subtotalTiyin: string;
  deliveryFeeTiyin: string;
  customerName: string;
  initialRegion: string | null;
  initialDistrict: string | null;
  initialAddress: string | null;
  options: CheckoutOptionsResult;
}

type FbqWindow = Window & {
  fbq?: (
    cmd: string,
    event: string,
    params: Record<string, unknown>,
    options?: { eventID?: string },
  ) => void;
};

export function CheckoutClient({
  slug,
  token,
  orderNumber,
  shopName,
  productName,
  offerTitle,
  quantity,
  subtotalTiyin,
  deliveryFeeTiyin,
  customerName,
  initialRegion,
  initialDistrict,
  initialAddress,
  options,
}: CheckoutClientProps) {
  const router = useRouter();
  const openedTrackedRef = useRef(false);
  const submittingRef = useRef(false);

  const defaultMethod: PaymentMethod | null = options.atmosFull?.enabled
    ? "atmos_full"
    : options.cod
      ? "cod"
      : options.atmosPrepay?.enabled
        ? "atmos_prepay"
        : null;

  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod | null>(
    defaultMethod,
  );
  const [region, setRegion] = useState<string>(initialRegion ?? "");
  const [district, setDistrict] = useState<string>(initialDistrict ?? "");
  const [address, setAddress] = useState<string>(initialAddress ?? "");
  const [comment, setComment] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const districts = region ? getDistrictsForRegion(region) : [];

  useEffect(() => {
    if (openedTrackedRef.current) return;
    openedTrackedRef.current = true;

    const url = `/api/v1/orders/${encodeURIComponent(token)}/checkout-opened`;
    void fetch(url, { method: "POST" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { ok?: boolean; data?: { eventId?: string } } | null) => {
        if (body?.ok && body.data?.eventId && typeof window !== "undefined") {
          const valueSom = toSoumNumber(parseDbTiyin(subtotalTiyin));
          (window as FbqWindow).fbq?.(
            "track",
            "InitiateCheckout",
            { value: valueSom, currency: "UZS" },
            { eventID: body.data.eventId },
          );
        }
      })
      .catch(() => {
        // Telemetry xatosi checkout oqimini to'xtatmaydi
      });
  }, [token, subtotalTiyin]);

  const handleRegionChange = (value: string | null) => {
    const nextRegion = value ?? "";
    setRegion(nextRegion);
    setDistrict("");
    if (errorMessage) setErrorMessage(null);
  };

  const handleDistrictChange = (value: string | null) => {
    setDistrict(value ?? "");
    if (errorMessage) setErrorMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || !selectedMethod) return;
    setErrorMessage(null);

    const requiresAddress =
      selectedMethod === "cod" || selectedMethod === "atmos_prepay";

    if (requiresAddress) {
      if (!region.trim()) {
        setErrorMessage(t("checkout.regionRequired"));
        return;
      }
      if (!district.trim()) {
        setErrorMessage(t("checkout.districtRequired"));
        return;
      }
      if (address.trim().length < 3) {
        setErrorMessage(t("checkout.addressTooShort"));
        return;
      }
    }

    const hasAddress =
      Boolean(region.trim()) &&
      Boolean(district.trim()) &&
      address.trim().length >= 3;

    submittingRef.current = true;
    setIsSubmitting(true);
    let navigated = false;

    try {
      const requestPay = () =>
        fetch(`/api/v1/orders/${encodeURIComponent(token)}/pay`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            method: selectedMethod,
            ...(hasAddress
              ? {
                  address: {
                    region: region.trim(),
                    district: district.trim(),
                    address: address.trim(),
                    ...(comment.trim() ? { comment: comment.trim() } : {}),
                  },
                }
              : {}),
          }),
        });

      let response = await requestPay();
      if (response.status === 409) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        response = await requestPay();
      }

      const body = (await response.json().catch(() => null)) as
        | { ok: true; data: { placed?: boolean; redirectUrl?: string } }
        | { ok: false; error?: { message?: string } }
        | null;

      if (!response.ok || !body || !body.ok) {
        setErrorMessage(
          body && !body.ok && body.error?.message
            ? body.error.message
            : t("checkout.submitError"),
        );
        return;
      }

      navigated = true;
      if (body.data.redirectUrl) {
        window.location.assign(body.data.redirectUrl);
        return;
      }
      router.push(
        `/shop/${encodeURIComponent(slug)}/result?t=${encodeURIComponent(token)}`,
      );
    } catch {
      setErrorMessage(t("checkout.submitError"));
    } finally {
      if (!navigated) {
        submittingRef.current = false;
        setIsSubmitting(false);
      }
    }
  };

  const fullIncentiveLabel = (() => {
    const full = options.atmosFull;
    if (!full) return null;
    if (full.incentiveType === "percent" && (full.incentiveValue ?? 0) > 0) {
      return t("checkout.fullOnlineDiscountPercent", {
        percent: full.incentiveValue!,
      });
    }
    if (full.incentiveType === "fixed" && (full.incentiveValue ?? 0) > 0) {
      return t("checkout.fullOnlineDiscountFixed", {
        amount: formatMoney(parseDbTiyin(full.incentiveValue!)),
      });
    }
    if (full.incentiveType === "free_delivery") {
      return t("checkout.fullOnlineFreeDelivery");
    }
    return null;
  })();

  const hasAnyMethod = Boolean(
    options.atmosFull || options.atmosPrepay || options.cod,
  );

  const deliveryFeeBigInt = parseDbTiyin(deliveryFeeTiyin);

  return (
    <div className="min-h-screen bg-slate-100">
      <div className="mx-auto min-h-screen max-w-[430px] bg-white shadow-sm">
        <header className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <span className="text-sm font-bold tracking-tight text-slate-900">
            {shopName}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-brand">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            {t("landing.trustedBadge")}
          </span>
        </header>

        <main className="space-y-5 px-4 py-5 pb-12">
          <div className="space-y-1">
            <p className="text-xs font-medium text-slate-500">
              {t("checkout.subtitle", {
                number: orderNumber,
                name: customerName,
              })}
            </p>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-950">
              {t("checkout.title")}
            </h1>
          </div>

          {/* Paket xulosasi */}
          <Card className="rounded-2xl border-slate-200 bg-slate-50/70 p-4 shadow-none">
            <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
              {t("checkout.summaryTitle")}
            </p>
            <div className="mt-2 flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-slate-950">
                  {productName}
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  {offerTitle} · {t("landing.quantityUnit", { count: quantity })}
                </p>
              </div>
              <p className="shrink-0 text-sm font-extrabold text-slate-950 tabular-nums">
                {formatMoney(parseDbTiyin(subtotalTiyin))}
              </p>
            </div>
            <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/80 pt-2.5 text-xs">
              <span className="text-slate-600">{t("checkout.deliveryLabel")}</span>
              <span className="font-semibold text-slate-900 tabular-nums">
                {deliveryFeeBigInt === 0n
                  ? t("checkout.deliveryFree")
                  : formatMoney(deliveryFeeBigInt)}
              </span>
            </div>
          </Card>

          {/* To'lov usuli kartochkalari */}
          <section aria-labelledby="payment-methods-heading" className="space-y-3">
            <h2
              id="payment-methods-heading"
              className="text-base font-bold tracking-tight text-slate-900"
            >
              {t("checkout.methodsTitle")}
            </h2>

            {!hasAnyMethod && (
              <p className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center text-sm text-slate-600">
                {t("checkout.noMethods")}
              </p>
            )}

            <div className="grid gap-3">
              {/* 1. To'liq onlayn (Atmos) */}
              {options.atmosFull &&
                (options.atmosFull.enabled ? (
                  <button
                    type="button"
                    data-testid="method-card-atmos_full"
                    onClick={() => setSelectedMethod("atmos_full")}
                    className="w-full text-left"
                  >
                    <Card
                      className={`rounded-2xl border-2 p-4 transition ${
                        selectedMethod === "atmos_full"
                          ? "border-brand bg-emerald-50/50 shadow-xs"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <CreditCard
                            className="mt-0.5 size-5 shrink-0 text-brand"
                            aria-hidden="true"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-slate-950">
                                {t("checkout.fullOnlineTitle")}
                              </span>
                              {fullIncentiveLabel && (
                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-brand-strong">
                                  {fullIncentiveLabel}
                                </span>
                              )}
                              {selectedMethod === "atmos_full" && (
                                <CheckCircle2
                                  className="size-4 text-brand"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-600">
                              {t("checkout.fullOnlineDesc")}
                            </p>
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <p className="text-sm font-extrabold text-slate-950">
                            {formatMoney(parseDbTiyin(options.atmosFull.dueNowTiyin))}
                          </p>
                        </div>
                      </div>
                    </Card>
                  </button>
                ) : (
                  <Card
                    data-testid="method-card-atmos_full"
                    aria-disabled="true"
                    className="relative cursor-not-allowed rounded-2xl border-2 border-slate-200 bg-slate-50/70 p-4 opacity-75"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <CreditCard
                          className="mt-0.5 size-5 shrink-0 text-slate-400"
                          aria-hidden="true"
                        />
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-800">
                              {t("checkout.fullOnlineTitle")}
                            </span>
                            {fullIncentiveLabel && (
                              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-brand-strong">
                                {fullIncentiveLabel}
                              </span>
                            )}
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                              {t("checkout.comingSoon")}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {t("checkout.fullOnlineDesc")}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p className="text-sm font-extrabold text-slate-900">
                          {formatMoney(parseDbTiyin(options.atmosFull.dueNowTiyin))}
                        </p>
                      </div>
                    </div>
                  </Card>
                ))}

              {/* 2. Predoplata (Atmos) */}
              {options.atmosPrepay &&
                (options.atmosPrepay.enabled ? (
                  <button
                    type="button"
                    data-testid="method-card-atmos_prepay"
                    onClick={() => setSelectedMethod("atmos_prepay")}
                    className="w-full text-left"
                  >
                    <Card
                      className={`rounded-2xl border-2 p-4 transition ${
                        selectedMethod === "atmos_prepay"
                          ? "border-brand bg-emerald-50/50 shadow-xs"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <Wallet
                            className="mt-0.5 size-5 shrink-0 text-brand"
                            aria-hidden="true"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-slate-950">
                                {t("checkout.prepayTitle")}
                              </span>
                              {selectedMethod === "atmos_prepay" && (
                                <CheckCircle2
                                  className="size-4 text-brand"
                                  aria-hidden="true"
                                />
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-600">
                              {t("checkout.prepayDesc", {
                                prepay: formatMoney(
                                  parseDbTiyin(options.atmosPrepay.prepayTiyin),
                                ),
                              })}
                            </p>
                          </div>
                        </div>
                        <div className="shrink-0 text-right tabular-nums">
                          <p className="text-sm font-extrabold text-slate-950">
                            {formatMoney(
                              parseDbTiyin(options.atmosPrepay.dueNowTiyin),
                            )}
                          </p>
                        </div>
                      </div>
                    </Card>
                  </button>
                ) : (
                  <Card
                    data-testid="method-card-atmos_prepay"
                    aria-disabled="true"
                    className="relative cursor-not-allowed rounded-2xl border-2 border-slate-200 bg-slate-50/70 p-4 opacity-75"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <Wallet
                          className="mt-0.5 size-5 shrink-0 text-slate-400"
                          aria-hidden="true"
                        />
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-800">
                              {t("checkout.prepayTitle")}
                            </span>
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                              {t("checkout.comingSoon")}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {t("checkout.prepayDesc", {
                              prepay: formatMoney(
                                parseDbTiyin(options.atmosPrepay.prepayTiyin),
                              ),
                            })}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p className="text-sm font-extrabold text-slate-900">
                          {formatMoney(
                            parseDbTiyin(options.atmosPrepay.dueNowTiyin),
                          )}
                        </p>
                      </div>
                    </div>
                  </Card>
                ))}

              {/* 3. Yetkazganda to'lash (COD) */}
              {options.cod && (
                <button
                  type="button"
                  data-testid="method-card-cod"
                  onClick={() => setSelectedMethod("cod")}
                  className="w-full text-left"
                >
                  <Card
                    className={`rounded-2xl border-2 p-4 transition ${
                      selectedMethod === "cod"
                        ? "border-brand bg-emerald-50/50 shadow-xs"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <Banknote
                          className="mt-0.5 size-5 shrink-0 text-brand"
                          aria-hidden="true"
                        />
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-950">
                              {t("checkout.codTitle")}
                            </span>
                            {selectedMethod === "cod" && (
                              <CheckCircle2
                                className="size-4 text-brand"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-600">
                            {t("checkout.codDesc")}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right tabular-nums">
                        <p className="text-sm font-extrabold text-slate-950">
                          {formatMoney(parseDbTiyin(options.cod.totalTiyin))}
                        </p>
                      </div>
                    </div>
                  </Card>
                </button>
              )}
            </div>
          </section>

          {/* Manzil formasi (COD va predoplata uchun majburiy) + yuborish */}
          {selectedMethod && (
            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {(selectedMethod === "cod" || selectedMethod === "atmos_prepay") && (
              <Card className="space-y-3.5 rounded-2xl border-slate-200 bg-white p-4 shadow-xs">
                <div className="flex items-center gap-2">
                  <MapPin
                    className="size-4 text-brand"
                    aria-hidden="true"
                  />
                  <h2 className="text-sm font-bold text-slate-950">
                    {t("checkout.addressTitle")}
                  </h2>
                </div>

                <div className="space-y-1.5">
                  <Label
                    htmlFor="checkout-region"
                    className="text-xs font-semibold text-slate-700"
                  >
                    {t("checkout.regionLabel")}
                  </Label>
                  <Select value={region} onValueChange={handleRegionChange}>
                    <SelectTrigger
                      id="checkout-region"
                      data-testid="region-select"
                      className="!h-12 w-full rounded-xl bg-white text-sm"
                    >
                      <SelectValue placeholder={t("checkout.regionPlaceholder")} />
                    </SelectTrigger>
                    <SelectContent>
                      {UZ_REGIONS.map((item) => (
                        <SelectItem key={item.name} value={item.name}>
                          {item.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label
                    htmlFor="checkout-district"
                    className="text-xs font-semibold text-slate-700"
                  >
                    {t("checkout.districtLabel")}
                  </Label>
                  <Select
                    value={district}
                    onValueChange={handleDistrictChange}
                    disabled={!region}
                  >
                    <SelectTrigger
                      id="checkout-district"
                      data-testid="district-select"
                      className="!h-12 w-full rounded-xl bg-white text-sm"
                    >
                      <SelectValue
                        placeholder={t("checkout.districtPlaceholder")}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {districts.map((dist) => (
                        <SelectItem key={dist} value={dist}>
                          {dist}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label
                    htmlFor="checkout-address"
                    className="text-xs font-semibold text-slate-700"
                  >
                    {t("checkout.addressLabel")}
                  </Label>
                  <Input
                    id="checkout-address"
                    name="address"
                    type="text"
                    required
                    value={address}
                    onChange={(e) => {
                      setAddress(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder={t("checkout.addressPlaceholder")}
                    className="h-12 rounded-xl text-base"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label
                    htmlFor="checkout-comment"
                    className="text-xs font-semibold text-slate-700"
                  >
                    {t("checkout.commentLabel")}
                  </Label>
                  <Input
                    id="checkout-comment"
                    name="comment"
                    type="text"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder={t("checkout.commentPlaceholder")}
                    className="h-12 rounded-xl text-base"
                  />
                </div>
              </Card>
              )}

              <div className="flex items-center justify-between rounded-xl bg-slate-50 px-4 py-3 text-sm">
                <span className="font-medium text-slate-600">
                  {t("checkout.codTotalLabel")}
                </span>
                <span className="text-base font-extrabold text-slate-950 tabular-nums">
                  {formatMoney(
                    parseDbTiyin(
                      selectedMethod === "atmos_full" && options.atmosFull
                        ? options.atmosFull.dueNowTiyin
                        : selectedMethod === "atmos_prepay" &&
                            options.atmosPrepay
                          ? options.atmosPrepay.dueNowTiyin
                          : (options.cod?.totalTiyin ?? "0"),
                    ),
                  )}
                </span>
              </div>

              {errorMessage && (
                <p
                  role="alert"
                  className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                >
                  {errorMessage}
                </p>
              )}

              <Button
                type="submit"
                disabled={isSubmitting}
                className="h-13 w-full rounded-xl bg-brand text-base font-bold text-white shadow-sm hover:bg-brand-strong"
              >
                {isSubmitting
                  ? t("checkout.submitting")
                  : selectedMethod === "cod"
                    ? t("checkout.submitCod")
                    : t("checkout.submitPay")}
              </Button>
            </form>
          )}

          <div className="pt-2 text-center">
            <Link
              href={`/shop/${encodeURIComponent(slug)}`}
              className="text-xs font-medium text-slate-500 underline underline-offset-2 hover:text-slate-700"
            >
              {t("checkout.backToShop")}
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}
