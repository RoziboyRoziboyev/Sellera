"use client";

import { createContext, use, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, ImagePlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { shrinkImage } from "@/lib/image-resize";
import {
  saveSellerFunnelAction,
  setSellerFunnelActiveAction,
} from "@/lib/seller/funnel-actions";
import type { SellerFunnelForm, SellerFunnelNeed } from "@/lib/seller/funnel-editor";
import type uzSeller from "../../../messages/uz.seller.json";

export type EditorLabels = (typeof uzSeller)["seller"]["editor"];

type Status = "draft" | "active" | "paused" | "archived";
type Form = Omit<SellerFunnelForm, "funnelId" | "expectedUpdatedAt" | "confirmOpenPriceChange">;
type NumberText = string;

export interface EditorValues
  extends Omit<Form, "deliveryFeeSoum" | "oldPriceSoum" | "offers" | "payment"> {
  deliveryFeeSoum: NumberText;
  oldPriceSoum: NumberText;
  offers: {
    title: string;
    quantity: NumberText;
    priceSoum: NumberText;
    badge: string;
    isDefault: boolean;
  }[];
  payment: {
    cod: boolean;
    atmos: boolean;
    prepay: boolean;
    prepayAmountSoum: NumberText;
    onlineIncentivePercent: NumberText;
  };
}

const AREA =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:outline-none sm:text-sm";
const FIELD = "h-11 text-base sm:h-10 sm:text-sm";

function Section({
  title,
  hint,
  collapsed,
  children,
}: {
  title: string;
  hint?: string;
  /** Ixtiyoriy bo'lim: yig'ilgan holda turadi. */
  collapsed?: boolean;
  children: React.ReactNode;
}) {
  const body = (
    <div className="space-y-4 px-4 pb-4 sm:px-5 sm:pb-5">
      {hint ? <p className="text-sm text-slate-600">{hint}</p> : null}
      {children}
    </div>
  );
  const heading = <h2 className="inline text-base font-semibold text-slate-900">{title}</h2>;
  if (collapsed === undefined) {
    return (
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="px-4 pt-4 pb-3 sm:px-5">{heading}</div>
        {body}
      </section>
    );
  }
  return (
    <details
      open={!collapsed}
      // Yig'ilgan bo'limda to'ldirilmagan maydon qolsa, ochib ko'rsatamiz (aks holda "Saqlash" jim qoladi)
      onInvalidCapture={(event) => {
        event.currentTarget.open = true;
      }}
      className="rounded-xl border border-slate-200 bg-white"
    >
      <summary className="cursor-pointer px-4 py-4 sm:px-5">{heading}</summary>
      {body}
    </details>
  );
}

/** Server rad etgan maydon: xato matni shu maydon ostida chiqadi. */
const InvalidField = createContext<{ id: string; text: string } | null>(null);

const FIELD_IDS: Record<string, string> = {
  productName: "ed-name",
  slug: "ed-slug",
  deliveryFeeSoum: "ed-delivery",
  oldPriceSoum: "ed-old",
  headline: "ed-headline",
  subheadline: "ed-sub",
  deliveryInfo: "ed-dinfo",
  ctaText: "ed-cta",
  videoUrl: "ed-video",
  countdownEndsAtLocal: "ed-cd",
  mxikCode: "ed-mxik",
  prepayAmountSoum: "ed-prepayAmountSoum",
  "seller.returnPolicy": "ed-s-return",
};
const OFFER_FIELDS: Record<string, string> = {
  title: "title",
  quantity: "qty",
  priceSoum: "price",
  badge: "badge",
};

function invalidFieldOf(errors: Record<string, string> | undefined) {
  for (const [key, text] of Object.entries(errors ?? {})) {
    const [group, index, name] = key.split(".");
    const id =
      FIELD_IDS[key] ??
      (group === "seller"
        ? `ed-s-${index}`
        : group === "offers" && name
          ? `of-${index}-${OFFER_FIELDS[name]}`
          : null);
    if (id) return { id, text };
  }
  return null;
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  const invalid = use(InvalidField);
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {invalid?.id === id ? (
        <p id={`${id}-error`} className="text-sm text-red-700">
          {invalid.text}
        </p>
      ) : null}
      {hint ? <p className="text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-red-700"
    >
      <Trash2 className="size-4" aria-hidden="true" />
      {label}
    </button>
  );
}

function replaceAt<T>(list: T[], index: number, patch: Partial<T>): T[] {
  return list.map((item, i) => (i === index ? { ...item, ...patch } : item));
}

export function FunnelEditor({
  funnelId,
  slug,
  initialStatus,
  initialUpdatedAt,
  initialNeeds,
  initialValues,
  atmosConnected,
  labels,
}: {
  funnelId: string;
  slug: string;
  initialStatus: Status;
  initialUpdatedAt: string;
  initialNeeds: SellerFunnelNeed[];
  initialValues: EditorValues;
  atmosConnected: boolean;
  labels: EditorLabels;
}) {
  const router = useRouter();
  const [values, setValues] = useState(initialValues);
  const [status, setStatus] = useState(initialStatus);
  const [needs, setNeeds] = useState(initialNeeds);
  const updatedAt = useRef(initialUpdatedAt);
  const [justActivated, setJustActivated] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [invalid, setInvalid] = useState<{ id: string; text: string } | null>(null);
  const [priceWarning, setPriceWarning] = useState(false);
  const [pending, startTransition] = useTransition();
  const [action, setAction] = useState<"save" | "status">("save");

  useEffect(() => {
    const field = invalid ? document.getElementById(invalid.id) : null;
    if (!field) return;
    field.closest("details")?.setAttribute("open", "");
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", `${field.id}-error`);
    field.focus();
    return () => {
      field.removeAttribute("aria-invalid");
      field.removeAttribute("aria-describedby");
    };
  }, [invalid]);

  function update(patch: Partial<EditorValues>) {
    setValues((prev) => ({ ...prev, ...patch }));
    setDirty(true);
    setMessage(null);
    setInvalid(null);
  }

  function save(confirmOpenPriceChange = false) {
    setAction("save");
    setMessage(null);
    setInvalid(null);
    setPriceWarning(false);
    startTransition(async () => {
      try {
        const res = await saveSellerFunnelAction({
          ...values,
          funnelId,
          expectedUpdatedAt: updatedAt.current,
          confirmOpenPriceChange,
          deliveryFeeSoum: Number(values.deliveryFeeSoum || 0),
          oldPriceSoum: values.oldPriceSoum ? Number(values.oldPriceSoum) : null,
          offers: values.offers.map((o) => ({
            ...o,
            quantity: Number(o.quantity),
            priceSoum: Number(o.priceSoum),
          })),
          payment: {
            ...values.payment,
            prepayAmountSoum: Number(values.payment.prepayAmountSoum || 0),
            onlineIncentivePercent: Number(values.payment.onlineIncentivePercent || 0),
          },
        });
        if (!res.ok) {
          if (res.code === "CONFIRM_OPEN_ORDERS") setPriceWarning(true);
          else {
            setMessage({ ok: false, text: res.error });
            setInvalid(invalidFieldOf(res.fieldErrors));
          }
          return;
        }
        updatedAt.current = res.updatedAt;
        setNeeds(res.needs);
        setDirty(false);
        setMessage({ ok: true, text: labels.saved });
        if (res.slug !== slug) {
          router.replace(`/kabinet/voronkalar/${encodeURIComponent(res.slug)}`);
        }
      } catch {
        setMessage({ ok: false, text: labels.networkError });
      }
    });
  }

  function setActive(active: boolean) {
    setAction("status");
    setMessage(null);
    startTransition(async () => {
      try {
        const res = await setSellerFunnelActiveAction({
          funnelId,
          expectedUpdatedAt: updatedAt.current,
          active,
        });
        if (!res.ok) {
          setMessage({ ok: false, text: res.error });
          return;
        }
        updatedAt.current = res.updatedAt;
        setStatus(res.status);
        setJustActivated(res.status === "active");
      } catch {
        setMessage({ ok: false, text: labels.networkError });
      }
    });
  }

  async function addImages(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setUploadErrors([]);
    setMessage(null);
    // Bitta yaroqsiz rasm qolganlarini to'xtatmaydi; qaysi fayl o'tmagani aytiladi
    const failed: string[] = [];
    for (const file of Array.from(files)) {
      try {
        const body = new FormData();
        body.append("funnelId", funnelId);
        body.append("file", await shrinkImage(file));
        const res = await fetch("/api/kabinet/upload", { method: "POST", body });
        const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
        const url = data.url;
        if (!res.ok || !url) {
          failed.push(`${file.name}: ${data.error ?? labels.images.failed}`);
          if (res.status === 401 || res.status === 429) break;
          continue;
        }
        setValues((prev) =>
          prev.images.includes(url) ? prev : { ...prev, images: [...prev.images, url] },
        );
        setDirty(true);
      } catch {
        failed.push(`${file.name}: ${labels.images.failed}`);
      }
    }
    setUploadErrors(failed);
    setUploading(false);
  }

  function moveImage(from: number, to: number) {
    const images = [...values.images];
    const [item] = images.splice(from, 1);
    images.splice(to, 0, item);
    update({ images });
  }

  const slugLocked = status !== "draft";
  const isActive = status === "active";
  const missingSeller = (["legalName", "phone", "address", "email", "returnPolicy"] as const)
    .filter((key) => !values.seller[key].trim())
    .map((key) => labels.sellerInfo[key]);

  return (
    <InvalidField value={invalid}>
    <div className="space-y-4 pb-24">
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <p
          className={`text-sm font-semibold ${isActive ? "text-emerald-700" : "text-slate-700"}`}
          data-status={status}
        >
          {labels.status[status]}
        </p>
        {!isActive && needs.length > 0 ? (
          <div className="rounded-lg bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
            <p className="font-semibold">{labels.readyTitle}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {needs.map((need) => (
                <li key={need}>
                  {labels.need[need]}
                  {need === "seller" && missingSeller.length > 0
                    ? `: ${missingSeller.join(", ")}`
                    : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {isActive ? (
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setActive(false)}
            >
              {labels.pause}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={pending || dirty || needs.length > 0}
              onClick={() => setActive(true)}
            >
              {pending && action === "status" ? labels.activating : labels.activate}
            </Button>
          )}
          <Link
            href={`/kabinet/voronkalar/${encodeURIComponent(slug)}/korish`}
            className="inline-flex h-9 items-center rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {labels.preview}
          </Link>
          {isActive ? (
            <a
              href={`/shop/${encodeURIComponent(slug)}`}
              target="_blank"
              rel="noopener"
              className="inline-flex h-9 items-center px-2 text-sm font-medium text-emerald-700 hover:underline"
            >
              {labels.open}
            </a>
          ) : null}
        </div>
        {justActivated && isActive ? (
          <div className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-950">
            <p className="font-semibold">{labels.live.title}</p>
            <ol className="mt-1.5 list-decimal space-y-1.5 pl-5">
              <li>
                <a
                  href={`/shop/${encodeURIComponent(slug)}`}
                  target="_blank"
                  rel="noopener"
                  className="font-medium underline underline-offset-2"
                >
                  {labels.live.order}
                </a>
              </li>
              <li>
                <Link href="/kabinet/ulanishlar#reklama" className="font-medium underline underline-offset-2">
                  {labels.live.ads}
                </Link>
              </li>
            </ol>
          </div>
        ) : null}
        {!isActive && dirty && needs.length === 0 ? (
          <p className="text-xs text-slate-600">{labels.saveFirst}</p>
        ) : null}
      </section>

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        // Yig'ilgan bo'limdagi to'ldirilmagan maydon ko'rinmay qolmasin
        onInvalidCapture={(e) => {
          (e.target as HTMLElement).closest("details")?.setAttribute("open", "");
        }}
      >
        <Section title={labels.product.title}>
          <Field id="ed-name" label={labels.product.name}>
            <Input
              id="ed-name"
              required
              minLength={2}
              maxLength={120}
              value={values.productName}
              onChange={(e) => update({ productName: e.target.value })}
              className={FIELD}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ed-delivery" label={labels.product.delivery}>
              <Input
                id="ed-delivery"
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                required
                value={values.deliveryFeeSoum}
                onChange={(e) => update({ deliveryFeeSoum: e.target.value })}
                className={FIELD}
              />
            </Field>
            <Field id="ed-slug" label={labels.product.slug} hint={labels.product.slugHint}>
              <Input
                id="ed-slug"
                required
                disabled={slugLocked}
                pattern="[a-z0-9]+(-[a-z0-9]+)*"
                minLength={2}
                maxLength={50}
                autoCapitalize="none"
                value={values.slug}
                onChange={(e) => update({ slug: e.target.value.toLowerCase() })}
                className={FIELD}
              />
            </Field>
          </div>
        </Section>

        <Section title={labels.offers.title} hint={labels.offers.hint}>
          {values.offers.map((offer, i) => (
            <fieldset key={i} className="space-y-3 rounded-lg border border-slate-200 p-3">
              <legend className="sr-only">{offer.title}</legend>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Field id={`of-${i}-title`} label={labels.offers.name}>
                  <Input
                    id={`of-${i}-title`}
                    required
                    maxLength={60}
                    value={offer.title}
                    onChange={(e) =>
                      update({ offers: replaceAt(values.offers, i, { title: e.target.value }) })
                    }
                    className={FIELD}
                  />
                </Field>
                <Field id={`of-${i}-qty`} label={labels.offers.qty}>
                  <Input
                    id={`of-${i}-qty`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={100}
                    required
                    value={offer.quantity}
                    onChange={(e) =>
                      update({ offers: replaceAt(values.offers, i, { quantity: e.target.value }) })
                    }
                    className={FIELD}
                  />
                </Field>
                <Field id={`of-${i}-price`} label={labels.offers.price}>
                  <Input
                    id={`of-${i}-price`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    required
                    value={offer.priceSoum}
                    onChange={(e) =>
                      update({ offers: replaceAt(values.offers, i, { priceSoum: e.target.value }) })
                    }
                    className={FIELD}
                  />
                </Field>
                <Field id={`of-${i}-badge`} label={labels.offers.badge}>
                  <Input
                    id={`of-${i}-badge`}
                    maxLength={40}
                    placeholder={labels.offers.badgePlaceholder}
                    value={offer.badge}
                    onChange={(e) =>
                      update({ offers: replaceAt(values.offers, i, { badge: e.target.value }) })
                    }
                    className={FIELD}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex min-h-10 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="default-offer"
                    checked={offer.isDefault}
                    onChange={() =>
                      update({
                        offers: values.offers.map((o, j) => ({ ...o, isDefault: j === i })),
                      })
                    }
                    className="size-4 accent-emerald-700"
                  />
                  {labels.offers.default}
                </label>
                {values.offers.length > 1 ? (
                  <RemoveButton
                    label={labels.remove}
                    onClick={() => {
                      const offers = values.offers.filter((_, j) => j !== i);
                      if (!offers.some((o) => o.isDefault)) {
                        offers[0] = { ...offers[0], isDefault: true };
                      }
                      update({ offers });
                    }}
                  />
                ) : null}
              </div>
            </fieldset>
          ))}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <Button
              type="button"
              variant="outline"
              disabled={values.offers.length >= 10}
              onClick={() => {
                const next = Math.max(...values.offers.map((o) => Number(o.quantity) || 0)) + 1;
                update({
                  offers: [
                    ...values.offers,
                    {
                      title: labels.offers.unit.replace("{count}", String(next)),
                      quantity: String(next),
                      priceSoum: "",
                      badge: "",
                      isDefault: false,
                    },
                  ],
                });
              }}
            >
              {labels.offers.add}
            </Button>
            <Field id="ed-old" label={labels.product.oldPrice}>
              <Input
                id="ed-old"
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                value={values.oldPriceSoum}
                onChange={(e) => update({ oldPriceSoum: e.target.value })}
                className={FIELD}
              />
            </Field>
          </div>
        </Section>

        <Section title={labels.images.title} hint={labels.images.hint}>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {values.images.map((url, i) => (
              <li key={url} className="overflow-hidden rounded-lg border border-slate-200">
                <div className="relative aspect-square bg-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="" className="size-full object-cover" />
                  {i === 0 ? (
                    <span className="absolute top-1.5 left-1.5 rounded bg-slate-900 px-1.5 py-0.5 text-xs font-medium text-white">
                      {labels.images.main}
                    </span>
                  ) : null}
                </div>
                <div className="flex justify-between">
                  <button
                    type="button"
                    disabled={i === 0}
                    aria-label={labels.images.left}
                    onClick={() => moveImage(i, i - 1)}
                    className="grid size-10 place-items-center text-slate-600 disabled:opacity-30"
                  >
                    <ChevronLeft className="size-5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={labels.remove}
                    onClick={() => update({ images: values.images.filter((u) => u !== url) })}
                    className="grid size-10 place-items-center text-slate-600 hover:text-red-700"
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={i === values.images.length - 1}
                    aria-label={labels.images.right}
                    onClick={() => moveImage(i, i + 1)}
                    className="grid size-10 place-items-center text-slate-600 disabled:opacity-30"
                  >
                    <ChevronRight className="size-5" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
            {values.images.length < 12 ? (
              <li>
                <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 p-2 text-center text-sm font-medium text-slate-700 focus-within:border-emerald-600 hover:border-emerald-600">
                  <ImagePlus className="size-6 text-slate-500" aria-hidden="true" />
                  {uploading ? labels.images.uploading : labels.images.add}
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    disabled={uploading}
                    className="sr-only"
                    onChange={(e) => {
                      const input = e.currentTarget;
                      void addImages(input.files).finally(() => {
                        input.value = "";
                      });
                    }}
                  />
                </label>
              </li>
            ) : null}
          </ul>
          {uploadErrors.length > 0 ? (
            <ul role="alert" className="space-y-1 text-sm break-words text-red-700">
              {uploadErrors.map((text, i) => (
                <li key={i}>{text}</li>
              ))}
            </ul>
          ) : null}
        </Section>

        <Section title={labels.texts.title}>
          <Field id="ed-headline" label={labels.texts.headline}>
            <Input
              id="ed-headline"
              required
              maxLength={200}
              value={values.headline}
              onChange={(e) => update({ headline: e.target.value })}
              className={FIELD}
            />
          </Field>
          <Field id="ed-sub" label={labels.texts.subheadline}>
            <textarea
              id="ed-sub"
              rows={3}
              maxLength={500}
              value={values.subheadline}
              onChange={(e) => update({ subheadline: e.target.value })}
              className={AREA}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="ed-dinfo" label={labels.texts.delivery}>
              <Input
                id="ed-dinfo"
                maxLength={300}
                placeholder={labels.texts.deliveryPlaceholder}
                value={values.deliveryInfo}
                onChange={(e) => update({ deliveryInfo: e.target.value })}
                className={FIELD}
              />
            </Field>
            <Field id="ed-cta" label={labels.texts.cta}>
              <Input
                id="ed-cta"
                required
                maxLength={40}
                value={values.ctaText}
                onChange={(e) => update({ ctaText: e.target.value })}
                className={FIELD}
              />
            </Field>
          </div>
        </Section>

        <Section title={labels.sellerInfo.title} hint={labels.sellerInfo.hint}>
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                ["legalName", "text", 200],
                ["phone", "tel", 40],
                ["address", "text", 300],
                ["email", "email", 254],
              ] as const
            ).map(([key, type, max]) => (
              <Field key={key} id={`ed-s-${key}`} label={labels.sellerInfo[key]}>
                <Input
                  id={`ed-s-${key}`}
                  type={type}
                  maxLength={max}
                  value={values.seller[key]}
                  onChange={(e) =>
                    update({ seller: { ...values.seller, [key]: e.target.value } })
                  }
                  className={FIELD}
                />
              </Field>
            ))}
          </div>
          <Field id="ed-s-return" label={labels.sellerInfo.returnPolicy}>
            <textarea
              id="ed-s-return"
              rows={4}
              maxLength={3000}
              value={values.seller.returnPolicy}
              onChange={(e) =>
                update({ seller: { ...values.seller, returnPolicy: e.target.value } })
              }
              className={AREA}
            />
          </Field>
        </Section>

        <Section title={labels.benefits.title} collapsed>
          {values.benefits.map((b, i) => (
            <div key={i} className="grid gap-3 rounded-lg border border-slate-200 p-3">
              <Field id={`be-${i}-t`} label={labels.benefits.name}>
                <Input
                  id={`be-${i}-t`}
                  required
                  maxLength={120}
                  value={b.title}
                  onChange={(e) =>
                    update({ benefits: replaceAt(values.benefits, i, { title: e.target.value }) })
                  }
                  className={FIELD}
                />
              </Field>
              <Field id={`be-${i}-x`} label={labels.benefits.text}>
                <Input
                  id={`be-${i}-x`}
                  required
                  maxLength={400}
                  value={b.text}
                  onChange={(e) =>
                    update({ benefits: replaceAt(values.benefits, i, { text: e.target.value }) })
                  }
                  className={FIELD}
                />
              </Field>
              <div>
                <RemoveButton
                  label={labels.remove}
                  onClick={() => update({ benefits: values.benefits.filter((_, j) => j !== i) })}
                />
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={values.benefits.length >= 12}
            onClick={() => update({ benefits: [...values.benefits, { title: "", text: "" }] })}
          >
            {labels.benefits.add}
          </Button>
        </Section>

        <Section
          title={labels.reviews.title}
          hint={labels.reviews.hint}
          collapsed
        >
          {values.reviews.map((r, i) => (
            <div key={i} className="grid gap-3 rounded-lg border border-slate-200 p-3">
              <div className="grid grid-cols-2 gap-3">
                <Field id={`re-${i}-n`} label={labels.reviews.name}>
                  <Input
                    id={`re-${i}-n`}
                    required
                    maxLength={80}
                    value={r.name}
                    onChange={(e) =>
                      update({ reviews: replaceAt(values.reviews, i, { name: e.target.value }) })
                    }
                    className={FIELD}
                  />
                </Field>
                <Field id={`re-${i}-r`} label={labels.reviews.rating}>
                  <select
                    id={`re-${i}-r`}
                    value={r.rating ?? ""}
                    onChange={(e) =>
                      update({
                        reviews: replaceAt(values.reviews, i, {
                          rating: e.target.value ? Number(e.target.value) : null,
                        }),
                      })
                    }
                    className={`${AREA} h-11 py-0 sm:h-10`}
                  >
                    <option value="">{labels.reviews.noRating}</option>
                    {[5, 4, 3, 2, 1].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <Field id={`re-${i}-t`} label={labels.reviews.text}>
                <textarea
                  id={`re-${i}-t`}
                  required
                  rows={2}
                  maxLength={1000}
                  value={r.text}
                  onChange={(e) =>
                    update({ reviews: replaceAt(values.reviews, i, { text: e.target.value }) })
                  }
                  className={AREA}
                />
              </Field>
              <div>
                <RemoveButton
                  label={labels.remove}
                  onClick={() => update({ reviews: values.reviews.filter((_, j) => j !== i) })}
                />
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={values.reviews.length >= 20}
            onClick={() =>
              update({ reviews: [...values.reviews, { name: "", text: "", rating: null }] })
            }
          >
            {labels.reviews.add}
          </Button>
        </Section>

        <Section title={labels.faq.title} collapsed>
          {values.faq.map((f, i) => (
            <div key={i} className="grid gap-3 rounded-lg border border-slate-200 p-3">
              <Field id={`fa-${i}-q`} label={labels.faq.q}>
                <Input
                  id={`fa-${i}-q`}
                  required
                  maxLength={300}
                  value={f.q}
                  onChange={(e) =>
                    update({ faq: replaceAt(values.faq, i, { q: e.target.value }) })
                  }
                  className={FIELD}
                />
              </Field>
              <Field id={`fa-${i}-a`} label={labels.faq.a}>
                <textarea
                  id={`fa-${i}-a`}
                  required
                  rows={2}
                  maxLength={1000}
                  value={f.a}
                  onChange={(e) =>
                    update({ faq: replaceAt(values.faq, i, { a: e.target.value }) })
                  }
                  className={AREA}
                />
              </Field>
              <div>
                <RemoveButton
                  label={labels.remove}
                  onClick={() => update({ faq: values.faq.filter((_, j) => j !== i) })}
                />
              </div>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={values.faq.length >= 20}
            onClick={() => update({ faq: [...values.faq, { q: "", a: "" }] })}
          >
            {labels.faq.add}
          </Button>
        </Section>

        <Section title={labels.extra.title} collapsed={!atmosConnected}>
          <label className="flex min-h-10 items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={values.countdownEnabled}
              onChange={(e) => update({ countdownEnabled: e.target.checked })}
              className="size-5 accent-emerald-700"
            />
            {labels.extra.countdown}
          </label>
          {values.countdownEnabled ? (
            <Field id="ed-cd" label={labels.extra.countdownEnds}>
              <Input
                id="ed-cd"
                type="datetime-local"
                required
                value={values.countdownEndsAtLocal}
                onChange={(e) => update({ countdownEndsAtLocal: e.target.value })}
                className={FIELD}
              />
            </Field>
          ) : null}
          <Field id="ed-video" label={labels.extra.video}>
            <Input
              id="ed-video"
              type="url"
              value={values.videoUrl}
              onChange={(e) => update({ videoUrl: e.target.value })}
              className={FIELD}
            />
          </Field>
          {atmosConnected ? (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              {(
                [
                  ["cod", labels.extra.cod],
                  ["atmos", labels.extra.atmos],
                  ["prepay", labels.extra.prepay],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex min-h-10 items-center gap-2.5 text-sm">
                  <input
                    type="checkbox"
                    checked={values.payment[key]}
                    onChange={(e) =>
                      update({ payment: { ...values.payment, [key]: e.target.checked } })
                    }
                    className="size-5 accent-emerald-700"
                  />
                  {label}
                </label>
              ))}
              <div className="grid gap-4 sm:grid-cols-3">
                {(
                  [
                    ["prepayAmountSoum", labels.extra.prepayAmount],
                    ["onlineIncentivePercent", labels.extra.discount],
                  ] as const
                ).map(([key, label]) => (
                  <Field key={key} id={`ed-${key}`} label={label}>
                    <Input
                      id={`ed-${key}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={key === "onlineIncentivePercent" ? 50 : undefined}
                      value={values.payment[key]}
                      onChange={(e) =>
                        update({ payment: { ...values.payment, [key]: e.target.value } })
                      }
                      className={FIELD}
                    />
                  </Field>
                ))}
                <Field id="ed-mxik" label={labels.extra.mxik}>
                  <Input
                    id="ed-mxik"
                    inputMode="numeric"
                    maxLength={25}
                    value={values.mxikCode}
                    onChange={(e) => update({ mxikCode: e.target.value })}
                    className={FIELD}
                  />
                </Field>
              </div>
            </div>
          ) : null}
        </Section>

        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white px-4 py-3 lg:left-60 lg:px-8">
          <div className="mx-auto max-w-7xl space-y-2">
            {priceWarning ? (
              <div role="alertdialog" aria-label={labels.confirmPriceTitle} className="space-y-2">
                <p className="text-sm text-amber-900">{labels.confirmPriceTitle}</p>
                <div className="flex gap-2">
                  <Button type="button" disabled={pending} onClick={() => save(true)}>
                    {labels.confirmPriceYes}
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setPriceWarning(false)}>
                    {labels.cancel}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <Button
                  type="submit"
                  disabled={pending || uploading || (!dirty && !needs.includes("other"))}
                  className="h-11 px-6 text-base"
                >
                  {pending && action === "save" ? labels.saving : labels.save}
                </Button>
                {message ? (
                  <p
                    role={message.ok ? "status" : "alert"}
                    className={`min-w-0 text-sm ${message.ok ? "text-emerald-700" : "text-red-700"}`}
                  >
                    {message.text}
                  </p>
                ) : dirty ? (
                  <p className="text-sm text-slate-600">{labels.unsaved}</p>
                ) : null}
              </div>
            )}
          </div>
        </div>
      </form>
    </div>
    </InvalidField>
  );
}
