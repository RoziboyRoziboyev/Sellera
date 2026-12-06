import { ChevronDown } from "lucide-react";
import { t } from "@/lib/i18n";

interface FaqItem {
  q: string;
  a: string;
}

interface FaqAccordionProps {
  items: FaqItem[];
}

export function FaqAccordion({ items }: FaqAccordionProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="faq-heading" className="space-y-3">
      <h2
        id="faq-heading"
        className="text-base font-bold tracking-tight text-slate-900"
      >
        {t("landing.faqTitle")}
      </h2>

      <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {items.map((item, idx) => (
          <details key={`${item.q}-${idx}`} className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-sm font-semibold text-slate-900 select-none">
              <span>{item.q}</span>
              <ChevronDown
                className="size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <p className="px-4 pb-3.5 text-xs leading-relaxed text-slate-600">
              {item.a}
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}
