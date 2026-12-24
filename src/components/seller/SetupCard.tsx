import { ChevronDown } from "lucide-react";

/** "Ulanishlar" qatori: yig'ilganda nomi, foydasi va holati; bosilsa sozlash ochiladi. */
export function SetupCard({
  title,
  benefit,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  benefit: string;
  badge: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details
      open={defaultOpen}
      className="group overflow-hidden rounded-xl border border-slate-200 bg-white"
    >
      <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3.5 hover:bg-slate-50 lg:px-5 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-slate-900">{title}</span>
          <span className="mt-0.5 block text-sm text-slate-600">{benefit}</span>
        </span>
        <span className="flex shrink-0 flex-wrap justify-end gap-1.5">{badge}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-5 shrink-0 text-slate-400 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="space-y-4 border-t border-slate-100 px-4 py-4 text-sm lg:px-5">{children}</div>
    </details>
  );
}
