import Link from "next/link";
import { Check } from "lucide-react";
import type { SellerStartSteps } from "@/lib/seller/funnel-editor";
import { tSeller } from "@/lib/seller/i18n";

/** Yangi do'kon uchun qadamlar; ishlab turgan do'konda ko'rinmaydi. */
export function StartChecklist({ steps }: { steps: SellerStartSteps }) {
  const pageHref = steps.funnelSlug
    ? `/kabinet/voronkalar/${encodeURIComponent(steps.funnelSlug)}`
    : "/kabinet/voronkalar/yangi";
  const items = [
    { key: "product", done: steps.product, href: pageHref },
    { key: "seller", done: steps.seller, href: pageHref },
    { key: "activate", done: steps.activate, href: pageHref },
    {
      key: "order",
      done: steps.order,
      // Sahifa yoqilmaguncha buyurtma berib bo'lmaydi
      href: steps.activeSlug ? `/shop/${encodeURIComponent(steps.activeSlug)}` : null,
    },
    { key: "telegram", done: steps.telegram, href: "/kabinet/ulanishlar" },
  ] as const;

  return (
    <section className="rounded-xl border border-emerald-200 bg-white p-4 sm:p-5">
      <h2 className="text-base font-semibold text-slate-900">{tSeller("seller.start.title")}</h2>
      <ol className="mt-3 space-y-1">
        {items.map((item, i) => (
          <li key={item.key} className="flex min-h-10 items-center gap-3 text-sm">
            <span
              aria-hidden="true"
              className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                item.done ? "bg-emerald-700 text-white" : "bg-slate-200 text-slate-700"
              }`}
            >
              {item.done ? <Check className="size-3.5" /> : i + 1}
            </span>
            {item.done ? (
              <span className="text-slate-500 line-through">
                {tSeller(`seller.start.${item.key}`)}
              </span>
            ) : item.href === null ? (
              <span className="text-slate-600">{tSeller(`seller.start.${item.key}`)}</span>
            ) : (
              <Link
                href={item.href}
                target={item.key === "order" ? "_blank" : undefined}
                className="font-medium text-emerald-800 underline underline-offset-2"
              >
                {tSeller(`seller.start.${item.key}`)}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
