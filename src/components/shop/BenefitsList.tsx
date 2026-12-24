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
        className="text-lg font-bold tracking-tight text-slate-900"
      >
        {t("landing.benefitsTitle")}
      </h2>

      <div className="space-y-4">
        {benefits.map((item, idx) => (
          <div
            key={`${item.title}-${idx}`}
            className="flex items-start gap-3"
          >
            <CheckCircle2
              className="mt-0.5 size-5 shrink-0 text-brand"
              aria-hidden="true"
            />
            <div>
              <h3 className="text-base font-semibold text-slate-900">{item.title}</h3>
              <p className="mt-0.5 text-sm leading-relaxed text-slate-600">
                {item.text}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
