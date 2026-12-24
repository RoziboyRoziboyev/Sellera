"use client";

import { useEffect, useRef } from "react";
import { ChevronDown } from "lucide-react";

/** "Ulanishlar" qatori: yig'ilganda nomi, foydasi va holati; bosilsa sozlash ochiladi. */
export function SetupCard({
  id,
  title,
  benefit,
  badge,
  defaultOpen = false,
  children,
}: {
  /** Shu nom bilan kelgan havola (`#reklama`) kartani ochib beradi. */
  id?: string;
  title: string;
  benefit: string;
  badge: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!id || !ref.current || window.location.hash !== `#${id}`) return;
    ref.current.open = true;
    ref.current.scrollIntoView({ block: "start" });
  }, [id]);

  return (
    <details
      ref={ref}
      id={id}
      open={defaultOpen}
      className="group scroll-mt-20 overflow-hidden rounded-xl border border-slate-200 bg-white"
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
