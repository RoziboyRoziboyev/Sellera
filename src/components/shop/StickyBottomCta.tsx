"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";

interface StickyBottomCtaProps {
  offerTitle: string;
  priceTiyin: string;
  ctaText: string;
  onCtaClick?: () => void;
}

export function StickyBottomCta({
  offerTitle,
  priceTiyin,
  ctaText,
  onCtaClick,
}: StickyBottomCtaProps) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const formEl = document.getElementById("order-form");
    if (!formEl || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setVisible(!entry.isIntersecting);
        }
      },
      { threshold: 0.2 },
    );

    observer.observe(formEl);
    return () => observer.disconnect();
  }, []);

  if (!visible) {
    return null;
  }

  const scrollToForm = () => {
    onCtaClick?.();
    const formEl = document.getElementById("order-form");
    formEl?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 !m-0 border-t border-slate-200 bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg backdrop-blur">
      <div className="mx-auto flex max-w-[430px] items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm text-slate-600">{offerTitle}</p>
          <p className="text-base font-extrabold text-slate-950 tabular-nums">
            {formatMoney(parseDbTiyin(priceTiyin))}
          </p>
        </div>
        <Button
          type="button"
          data-testid="sticky-cta-button"
          onClick={scrollToForm}
          className="h-12 shrink-0 rounded-xl bg-brand px-5 text-base font-bold text-white hover:bg-brand-strong"
        >
          {ctaText}
        </Button>
      </div>
    </div>
  );
}
