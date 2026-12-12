import Image from "next/image";
import { BadgeCheck, Star } from "lucide-react";
import { t } from "@/lib/i18n";

export interface ReviewItem {
  name: string;
  text: string;
  image?: string | null;
  verified?: boolean;
  rating?: number | null;
}

interface ReviewsListProps {
  reviews: ReviewItem[];
}

export function ReviewsList({ reviews }: ReviewsListProps) {
  if (reviews.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="reviews-heading" className="space-y-3">
      <h2
        id="reviews-heading"
        className="text-base font-bold tracking-tight text-slate-900"
      >
        {t("landing.reviewsTitle")}
      </h2>

      <div className="grid gap-3">
        {reviews.map((review, idx) => {
          const rating =
            typeof review.rating === "number" &&
            Number.isInteger(review.rating) &&
            review.rating >= 1 &&
            review.rating <= 5
              ? review.rating
              : null;

          return (
            <article
              key={`${review.name}-${idx}`}
              className="space-y-2 rounded-xl border border-slate-200 bg-white p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold text-slate-900">
                    {review.name}
                  </span>
                  {review.verified === true && (
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-brand">
                      <BadgeCheck className="size-3.5" aria-hidden="true" />
                      {t("landing.verifiedBuyer")}
                    </span>
                  )}
                </div>
                {rating !== null && (
                  <div
                    role="img"
                    className="flex items-center gap-0.5"
                    aria-label={t("landing.ratingLabel", { rating })}
                  >
                    {Array.from({ length: 5 }).map((_, starIdx) => (
                      <Star
                        key={starIdx}
                        className={
                          starIdx < rating
                            ? "size-3.5 fill-amber-400 text-amber-400"
                            : "size-3.5 text-slate-300"
                        }
                        aria-hidden="true"
                      />
                    ))}
                  </div>
                )}
              </div>

              <p className="text-xs leading-relaxed text-slate-700">
                {review.text}
              </p>

              {review.image && (
                <div className="relative h-44 w-full overflow-hidden rounded-lg bg-slate-100">
                  <Image
                    src={review.image}
                    alt={review.name}
                    fill
                    sizes="(max-width: 440px) 100vw, 390px"
                    className="object-cover"
                  />
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
