"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateFunnelContentAction } from "@/lib/admin/actions";
import type { FunnelContent } from "@/lib/funnel/schema";
import { display as displayPhone } from "@/lib/phone";

const MAX_CLIENT_UPLOAD_BYTES = 3 * 1024 * 1024;

export interface FunnelContentLabels {
  generalSection: string;
  shopNameLabel: string;
  headlineLabel: string;
  subheadlineLabel: string;
  ctaTextLabel: string;
  deliveryInfoLabel: string;
  privacyUrlLabel: string;
  sellerSection: string;
  sellerHint: string;
  sellerLegalName: string;
  sellerPhone: string;
  sellerAddress: string;
  sellerEmail: string;
  sellerReturnPolicy: string;
  sellerReturnPolicyHint: string;
  imagesTitle: string;
  uploadImage: string;
  uploadingImage: string;
  uploadHint: string;
  addImageUrlLabel: string;
  addImageUrlButton: string;
  videoUrlLabel: string;
  countdownTitle: string;
  countdownEnabled: string;
  countdownEndsAt: string;
  countdownTzHint: string;
  stockBadgeTitle: string;
  stockBadgeEnabled: string;
  benefitsTitle: string;
  addBenefit: string;
  benefitTitle: string;
  benefitText: string;
  reviewsTitle: string;
  addReview: string;
  reviewName: string;
  reviewText: string;
  reviewImage: string;
  reviewUpload: string;
  reviewRating: string;
  reviewRatingNone: string;
  reviewVerified: string;
  reviewVerifiedHint: string;
  faqTitle: string;
  addFaq: string;
  faqQuestion: string;
  faqAnswer: string;
  itemUp: string;
  itemDown: string;
  itemRemove: string;
  saveButton: string;
  savingButton: string;
  savedMessage: string;
}

function moveItem<T>(arr: T[], from: number, to: number): T[] {
  if (to < 0 || to >= arr.length) return arr;
  const copy = [...arr];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

export function FunnelContentForm({
  workspaceId,
  funnelId,
  slug,
  initialUpdatedAt,
  initialContent,
  initialCountdownEndsAtLocal,
  labels,
}: {
  workspaceId: string;
  funnelId: string;
  slug: string;
  initialUpdatedAt: string;
  initialContent: FunnelContent;
  initialCountdownEndsAtLocal: string;
  labels: FunnelContentLabels;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [updatedAtOverride, setUpdatedAtOverride] = useState<{
    base: string;
    current: string;
  } | null>(null);
  const expectedUpdatedAt =
    updatedAtOverride && updatedAtOverride.base === initialUpdatedAt
      ? updatedAtOverride.current
      : initialUpdatedAt;
  const [shopName, setShopName] = useState(initialContent.shopName);
  const [headline, setHeadline] = useState(initialContent.headline);
  const [subheadline, setSubheadline] = useState(initialContent.subheadline);
  const [ctaText, setCtaText] = useState(initialContent.ctaText);
  const [deliveryInfo, setDeliveryInfo] = useState(initialContent.deliveryInfo);
  const [privacyUrl, setPrivacyUrl] = useState(initialContent.privacyUrl);
  const [seller, setSeller] = useState({
    ...initialContent.seller,
    phone: displayPhone(initialContent.seller.phone),
  });
  const [images, setImages] = useState<string[]>(initialContent.images);
  const [manualImageUrl, setManualImageUrl] = useState("");
  const [videoUrl, setVideoUrl] = useState(initialContent.videoUrl ?? "");
  const [countdownEnabled, setCountdownEnabled] = useState(
    initialContent.countdown.enabled,
  );
  const [countdownEndsAtLocal, setCountdownEndsAtLocal] = useState(
    initialCountdownEndsAtLocal,
  );
  const [stockBadgeEnabled, setStockBadgeEnabled] = useState(
    initialContent.stockBadge.enabled,
  );
  const [benefits, setBenefits] = useState(
    initialContent.benefits.map((b, i) => ({ ...b, key: `b-${i}` })),
  );
  const [reviews, setReviews] = useState(
    initialContent.reviews.map((r, i) => ({
      name: r.name,
      text: r.text,
      image: r.image ?? "",
      verified: Boolean(r.verified),
      rating: r.rating !== null && r.rating !== undefined ? String(r.rating) : "",
      key: `r-${i}`,
    })),
  );
  const [faq, setFaq] = useState(
    initialContent.faq.map((f, i) => ({ ...f, key: `f-${i}` })),
  );

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  async function uploadSingleFile(file: File): Promise<string | null> {
    setUploadError(null);
    if (file.size > MAX_CLIENT_UPLOAD_BYTES) {
      setUploadError("Rasm hajmi 3 MB dan oshmasligi kerak");
      return null;
    }

    const formData = new FormData();
    formData.append("workspaceId", workspaceId);
    formData.append("funnelId", funnelId);
    formData.append("file", file);

    setUploading(true);
    try {
      const response = await fetch("/api/admin/upload", {
        method: "POST",
        body: formData,
      });
      const json = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !json.url) {
        setUploadError(json.error ?? "Rasmni yuklashda xato");
        return null;
      }
      return json.url;
    } catch {
      setUploadError("Rasmni yuklashda tarmoq xatosi");
      return null;
    } finally {
      setUploading(false);
    }
  }

  async function handleGalleryUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const url = await uploadSingleFile(file);
    if (url) {
      setImages((prev) => [...prev, url]);
    }
  }

  async function handleReviewImageUpload(
    index: number,
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const url = await uploadSingleFile(file);
    if (url) {
      setReviews((prev) =>
        prev.map((item, i) => (i === index ? { ...item, image: url } : item)),
      );
    }
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setSaved(false);

    startTransition(async () => {
      const res = await updateFunnelContentAction({
        workspaceId,
        funnelId,
        slug,
        expectedUpdatedAt,
        content: {
          shopName,
          headline,
          subheadline,
          images,
          videoUrl: videoUrl.trim() ? videoUrl.trim() : null,
          countdownEnabled,
          countdownEndsAtLocal,
          stockBadgeEnabled,
          benefits: benefits.map(({ title, text }) => ({ title, text })),
          reviews: reviews.map((r) => ({
            name: r.name,
            text: r.text,
            image: r.image.trim() ? r.image.trim() : null,
            verified: Boolean(r.verified),
            rating: r.rating ? Number(r.rating) : null,
          })),
          faq: faq.map(({ q, a }) => ({ q, a })),
          ctaText,
          deliveryInfo,
          privacyUrl,
          seller,
        },
      });

      if (!res.ok) {
        setError(res.error);
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        return;
      }

      setUpdatedAtOverride({ base: initialUpdatedAt, current: res.updatedAt });
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      ) : null}

      {saved ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {labels.savedMessage}
        </div>
      ) : null}

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          {labels.generalSection}
        </h2>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="content-shop-name">{labels.shopNameLabel}</Label>
            <Input
              id="content-shop-name"
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              required
            />
            {fieldErrors.shopName ? (
              <p className="text-xs text-red-600">{fieldErrors.shopName}</p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="content-cta">{labels.ctaTextLabel}</Label>
            <Input
              id="content-cta"
              value={ctaText}
              onChange={(e) => setCtaText(e.target.value)}
              required
            />
            {fieldErrors.ctaText ? (
              <p className="text-xs text-red-600">{fieldErrors.ctaText}</p>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="content-headline">{labels.headlineLabel}</Label>
          <Input
            id="content-headline"
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
            required
          />
          {fieldErrors.headline ? (
            <p className="text-xs text-red-600">{fieldErrors.headline}</p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="content-subheadline">{labels.subheadlineLabel}</Label>
          <textarea
            id="content-subheadline"
            rows={2}
            value={subheadline}
            onChange={(e) => setSubheadline(e.target.value)}
            className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="content-delivery">{labels.deliveryInfoLabel}</Label>
            <Input
              id="content-delivery"
              value={deliveryInfo}
              onChange={(e) => setDeliveryInfo(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="content-privacy">{labels.privacyUrlLabel}</Label>
            <Input
              id="content-privacy"
              value={privacyUrl}
              onChange={(e) => setPrivacyUrl(e.target.value)}
            />
          </div>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            {labels.sellerSection}
          </h2>
          <p className="mt-1 text-xs text-slate-500">{labels.sellerHint}</p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {(
            [
              ["legalName", labels.sellerLegalName, "text"],
              ["phone", labels.sellerPhone, "tel"],
              ["address", labels.sellerAddress, "text"],
              ["email", labels.sellerEmail, "email"],
            ] as const
          ).map(([key, label, type]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`content-seller-${key}`}>{label}</Label>
              <Input
                id={`content-seller-${key}`}
                type={type}
                value={seller[key]}
                onChange={(e) =>
                  setSeller((prev) => ({ ...prev, [key]: e.target.value }))
                }
              />
              {fieldErrors[`seller.${key}`] ? (
                <p className="text-xs text-red-600">
                  {fieldErrors[`seller.${key}`]}
                </p>
              ) : null}
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="content-seller-return">
            {labels.sellerReturnPolicy}
          </Label>
          <textarea
            id="content-seller-return"
            rows={4}
            value={seller.returnPolicy}
            onChange={(e) =>
              setSeller((prev) => ({ ...prev, returnPolicy: e.target.value }))
            }
            className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          />
          <p className="text-xs text-slate-500">
            {labels.sellerReturnPolicyHint}
          </p>
          {fieldErrors["seller.returnPolicy"] ? (
            <p className="text-xs text-red-600">
              {fieldErrors["seller.returnPolicy"]}
            </p>
          ) : null}
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          {labels.imagesTitle}
        </h2>

        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={uploading}
              onChange={handleGalleryUpload}
              className="sr-only"
            />
            {uploading ? labels.uploadingImage : labels.uploadImage}
          </label>
          <span className="text-xs text-slate-500">{labels.uploadHint}</span>
        </div>

        {uploadError ? (
          <p className="text-xs text-red-600">{uploadError}</p>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Input
            placeholder={labels.addImageUrlLabel}
            value={manualImageUrl}
            onChange={(e) => setManualImageUrl(e.target.value)}
            className="flex-1"
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              const trimmed = manualImageUrl.trim();
              if (!trimmed) return;
              setImages((prev) => [...prev, trimmed]);
              setManualImageUrl("");
            }}
          >
            {labels.addImageUrlButton}
          </Button>
        </div>

        {images.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {images.map((url, idx) => (
              <div
                key={`${url}-${idx}`}
                className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={`${headline} #${idx + 1}`}
                  className="size-16 shrink-0 rounded border border-slate-200 object-cover"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="truncate font-mono text-[11px] text-slate-500">
                    {url}
                  </div>
                  <div className="flex gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={idx === 0}
                      onClick={() =>
                        setImages((prev) => moveItem(prev, idx, idx - 1))
                      }
                    >
                      {labels.itemUp}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={idx === images.length - 1}
                      onClick={() =>
                        setImages((prev) => moveItem(prev, idx, idx + 1))
                      }
                    >
                      {labels.itemDown}
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        setImages((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      {labels.itemRemove}
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <div className="space-y-1.5 pt-2">
          <Label htmlFor="content-video-url">{labels.videoUrlLabel}</Label>
          <Input
            id="content-video-url"
            value={videoUrl}
            onChange={(e) => setVideoUrl(e.target.value)}
            placeholder="https://..."
          />
          {fieldErrors.videoUrl ? (
            <p className="text-xs text-red-600">{fieldErrors.videoUrl}</p>
          ) : null}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">
            {labels.countdownTitle}
          </h2>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={countdownEnabled}
              onChange={(e) => setCountdownEnabled(e.target.checked)}
            />
            <span>{labels.countdownEnabled}</span>
          </label>
          <div className="space-y-1.5">
            <Label htmlFor="countdown-ends-at">{labels.countdownEndsAt}</Label>
            <Input
              id="countdown-ends-at"
              type="datetime-local"
              disabled={!countdownEnabled}
              value={countdownEndsAtLocal}
              onChange={(e) => setCountdownEndsAtLocal(e.target.value)}
            />
            <p className="text-xs text-slate-500">{labels.countdownTzHint}</p>
            {fieldErrors["countdown.endsAt"] ? (
              <p className="text-xs text-red-600">
                {fieldErrors["countdown.endsAt"]}
              </p>
            ) : null}
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">
            {labels.stockBadgeTitle}
          </h2>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={stockBadgeEnabled}
              onChange={(e) => setStockBadgeEnabled(e.target.checked)}
            />
            <span>{labels.stockBadgeEnabled}</span>
          </label>
        </div>
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {labels.benefitsTitle}
          </h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setBenefits((prev) => [
                ...prev,
                { key: `b-${Date.now()}`, title: "", text: "" },
              ])
            }
          >
            {labels.addBenefit}
          </Button>
        </div>

        {benefits.map((b, idx) => (
          <div
            key={b.key}
            className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-xs">{labels.benefitTitle}</Label>
                <Input
                  value={b.title}
                  onChange={(e) =>
                    setBenefits((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, title: e.target.value } : row,
                      ),
                    )
                  }
                  required
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">{labels.benefitText}</Label>
                <Input
                  value={b.text}
                  onChange={(e) =>
                    setBenefits((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, text: e.target.value } : row,
                      ),
                    )
                  }
                  required
                />
              </div>
            </div>
            <div className="flex gap-1">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={idx === 0}
                onClick={() => setBenefits((prev) => moveItem(prev, idx, idx - 1))}
              >
                {labels.itemUp}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={idx === benefits.length - 1}
                onClick={() => setBenefits((prev) => moveItem(prev, idx, idx + 1))}
              >
                {labels.itemDown}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setBenefits((prev) => prev.filter((_, i) => i !== idx))
                }
              >
                {labels.itemRemove}
              </Button>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {labels.reviewsTitle}
          </h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setReviews((prev) => [
                ...prev,
                {
                  key: `r-${Date.now()}`,
                  name: "",
                  text: "",
                  image: "",
                  verified: false,
                  rating: "",
                },
              ])
            }
          >
            {labels.addReview}
          </Button>
        </div>

        {reviews.map((r, idx) => (
          <div
            key={r.key}
            className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs">{labels.reviewName}</Label>
                <Input
                  value={r.name}
                  onChange={(e) =>
                    setReviews((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, name: e.target.value } : row,
                      ),
                    )
                  }
                  required
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs">{labels.reviewRating}</Label>
                <select
                  value={r.rating}
                  onChange={(e) =>
                    setReviews((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, rating: e.target.value } : row,
                      ),
                    )
                  }
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm"
                >
                  <option value="">{labels.reviewRatingNone}</option>
                  <option value="5">5</option>
                  <option value="4">4</option>
                  <option value="3">3</option>
                  <option value="2">2</option>
                  <option value="1">1</option>
                </select>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">{labels.reviewImage}</Label>
                <div className="flex gap-1.5">
                  <Input
                    value={r.image}
                    onChange={(e) =>
                      setReviews((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, image: e.target.value } : row,
                        ),
                      )
                    }
                    placeholder="https://..."
                  />
                  <label className="inline-flex shrink-0 cursor-pointer items-center rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={uploading}
                      onChange={(e) => handleReviewImageUpload(idx, e)}
                      className="sr-only"
                    />
                    {labels.reviewUpload}
                  </label>
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">{labels.reviewText}</Label>
              <textarea
                rows={2}
                value={r.text}
                onChange={(e) =>
                  setReviews((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, text: e.target.value } : row,
                    ),
                  )
                }
                required
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={r.verified}
                    onChange={(e) =>
                      setReviews((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, verified: e.target.checked } : row,
                        ),
                      )
                    }
                  />
                  <span>{labels.reviewVerified}</span>
                </label>
                <p className="text-[11px] text-amber-800">
                  {labels.reviewVerifiedHint}
                </p>
              </div>

              <div className="flex gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={idx === 0}
                  onClick={() => setReviews((prev) => moveItem(prev, idx, idx - 1))}
                >
                  {labels.itemUp}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={idx === reviews.length - 1}
                  onClick={() => setReviews((prev) => moveItem(prev, idx, idx + 1))}
                >
                  {labels.itemDown}
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    setReviews((prev) => prev.filter((_, i) => i !== idx))
                  }
                >
                  {labels.itemRemove}
                </Button>
              </div>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            {labels.faqTitle}
          </h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setFaq((prev) => [
                ...prev,
                { key: `f-${Date.now()}`, q: "", a: "" },
              ])
            }
          >
            {labels.addFaq}
          </Button>
        </div>

        {faq.map((f, idx) => (
          <div
            key={f.key}
            className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3"
          >
            <div className="space-y-1">
              <Label className="text-xs">{labels.faqQuestion}</Label>
              <Input
                value={f.q}
                onChange={(e) =>
                  setFaq((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, q: e.target.value } : row,
                    ),
                  )
                }
                required
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{labels.faqAnswer}</Label>
              <textarea
                rows={2}
                value={f.a}
                onChange={(e) =>
                  setFaq((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, a: e.target.value } : row,
                    ),
                  )
                }
                required
                className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
              />
            </div>
            <div className="flex gap-1">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={idx === 0}
                onClick={() => setFaq((prev) => moveItem(prev, idx, idx - 1))}
              >
                {labels.itemUp}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={idx === faq.length - 1}
                onClick={() => setFaq((prev) => moveItem(prev, idx, idx + 1))}
              >
                {labels.itemDown}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setFaq((prev) => prev.filter((_, i) => i !== idx))
                }
              >
                {labels.itemRemove}
              </Button>
            </div>
          </div>
        ))}
      </section>

      <Button type="submit" disabled={isPending || uploading}>
        {isPending ? labels.savingButton : labels.saveButton}
      </Button>
    </form>
  );
}
