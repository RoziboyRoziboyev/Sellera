"use client";

import { useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, PlayCircle, ShoppingBag } from "lucide-react";
import { t } from "@/lib/i18n";

interface GalleryProps {
  images: string[];
  headline: string;
  shopName: string;
  discountPercent: number | null;
  videoUrl: string | null;
}

export function Gallery({
  images,
  headline,
  shopName,
  discountPercent,
  videoUrl,
}: GalleryProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const total = images.length;
  const activeImage = images[activeIndex] ?? null;

  const goPrev = () => {
    setActiveIndex((prev) => (prev === 0 ? total - 1 : prev - 1));
  };

  const goNext = () => {
    setActiveIndex((prev) => (prev === total - 1 ? 0 : prev + 1));
  };

  return (
    <section aria-label={headline} className="relative bg-slate-100">
      <div className="relative aspect-square w-full overflow-hidden bg-slate-100">
        {activeImage ? (
          <Image
            src={activeImage}
            alt={headline}
            fill
            loading={activeIndex === 0 ? "eager" : "lazy"}
            fetchPriority={activeIndex === 0 ? "high" : undefined}
            sizes="(max-width: 440px) 100vw, 430px"
            className="object-cover"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-emerald-950 p-8 text-center text-white">
            <ShoppingBag className="mb-3 size-12 text-emerald-400" aria-hidden="true" />
            <p className="text-xs font-medium tracking-wider text-emerald-300 uppercase">
              {shopName}
            </p>
            <p className="mt-2 line-clamp-3 text-lg font-bold">{headline}</p>
          </div>
        )}

        {discountPercent !== null && (
          <span className="absolute top-3 left-3 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white shadow-sm">
            {t("landing.discountBadge", { percent: discountPercent })}
          </span>
        )}

        {total > 1 && (
          <>
            <button
              type="button"
              onClick={goPrev}
              aria-label={t("landing.previousImage")}
              className="absolute top-1/2 left-2.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-slate-900 shadow-sm backdrop-blur transition hover:bg-white"
            >
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={goNext}
              aria-label={t("landing.nextImage")}
              className="absolute top-1/2 right-2.5 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-white/85 text-slate-900 shadow-sm backdrop-blur transition hover:bg-white"
            >
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
            <span className="absolute right-3 bottom-3 rounded-full bg-slate-950/70 px-2.5 py-0.5 text-xs font-medium text-white tabular-nums">
              {t("landing.photoCounter", { current: activeIndex + 1, total })}
            </span>
          </>
        )}

        {videoUrl && (
          <a
            href={videoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-slate-950/80 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur transition hover:bg-slate-950"
          >
            <PlayCircle className="size-4 text-emerald-400" aria-hidden="true" />
            {t("landing.videoLabel")}
          </a>
        )}
      </div>

      {total > 1 && (
        <div className="flex gap-2 overflow-x-auto bg-white px-4 py-2.5">
          {images.map((src, idx) => (
            <button
              key={`${src}-${idx}`}
              type="button"
              onClick={() => setActiveIndex(idx)}
              aria-label={t("landing.thumbnailLabel", { index: idx + 1 })}
              className={`relative size-14 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                idx === activeIndex
                  ? "border-brand ring-2 ring-brand/20"
                  : "border-slate-200 opacity-75 hover:opacity-100"
              }`}
            >
              <Image
                src={src}
                alt={`${headline} ${idx + 1}`}
                fill
                loading="lazy"
                sizes="56px"
                className="object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
