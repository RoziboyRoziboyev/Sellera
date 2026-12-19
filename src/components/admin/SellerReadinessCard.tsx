import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tAdmin, type AdminMessageKey } from "@/lib/admin/i18n";
import type { ReadinessStatus, SellerReadiness } from "@/lib/admin/readiness-shared";

const ICON: Record<ReadinessStatus, string> = { ok: "✅", warn: "⚠️", fail: "❌" };

/** M18: "Pilotga tayyorlik" kartasi — faqat ko'rish, hech narsani o'zgartirmaydi. */
export function SellerReadinessCard({ readiness }: { readiness: SellerReadiness | null }) {
  return (
    <Card className="bg-white" data-testid="seller-readiness">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>{tAdmin("admin.readiness.title")}</span>
          {readiness ? <ReadinessBadge readiness={readiness} /> : null}
        </CardTitle>
        <p className="text-xs text-slate-500">{tAdmin("admin.readiness.subtitle")}</p>
      </CardHeader>
      <CardContent>
        {!readiness ? (
          <p className="text-sm text-slate-500">{tAdmin("admin.readiness.unavailable")}</p>
        ) : (
          <ol className="divide-y divide-slate-100 text-sm">
            {readiness.checks.map((c) => (
              <li key={c.id} className="flex items-start justify-between gap-3 py-1.5">
                <span>
                  <span className="mr-2">{ICON[c.status]}</span>
                  {tAdmin(`admin.readiness.checks.${c.id}` as AdminMessageKey)}
                </span>
                <span
                  className={
                    c.status === "ok"
                      ? "text-right text-slate-500"
                      : c.status === "warn"
                        ? "text-right text-amber-700"
                        : "text-right font-medium text-red-700"
                  }
                >
                  {tAdmin(`admin.readiness.notes.${c.note}` as AdminMessageKey, c.params)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

export function ReadinessBadge({ readiness }: { readiness: SellerReadiness }) {
  return readiness.ready ? (
    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
      ✅ {tAdmin("admin.readiness.ready")}
    </span>
  ) : (
    <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
      ⚠️ {tAdmin("admin.readiness.problems", { n: readiness.problems })}
    </span>
  );
}
