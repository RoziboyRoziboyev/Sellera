import { CheckCircle2 } from "lucide-react";
import { t } from "@/lib/i18n";

interface BenefitItem {
  title: string;
  text: string;
}

interface BenefitsListProps {
  benefits: BenefitItem[];
}

export function BenefitsList({ benefits }: BenefitsListProps) {
  if (benefits.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="benefits-heading" className="space-y-3">
      <h2
        id="benefits-heading"
        className="text-base font-bold tracking-tight text-slate-900"
      >
        {t("landing.benefitsTitle")}
      </h2>

      <div className="grid gap-2.5">
        {benefits.map((item, idx) => (
          <div
            key={`${item.title}-${idx}`}
            className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-3.5"
          >
            <CheckCircle2
              className="mt-0.5 size-5 shrink-0 text-brand"
              aria-hidden="true"
            />
            <div>
              <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                {item.text}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
