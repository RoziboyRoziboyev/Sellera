import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AdminPageSkeleton } from "@/components/admin/AdminShell";
import { FunnelPreviewBody } from "@/components/panel/FunnelPreviewBody";
import { tAdmin } from "@/lib/admin/i18n";
import { getFunnelForPreview } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";

interface AdminFunnelPreviewPageProps {
  params: Promise<{ slug: string }>;
}

async function FunnelPreviewInner({ params }: AdminFunnelPreviewPageProps) {
  await connection();
  await requireAdmin({ allowE2EFixtureReadOnly: true });
  const { slug } = await params;

  const preview = await getFunnelForPreview(slug);
  if (!preview) {
    notFound();
  }

  const { funnelData: funnel, status } = preview;

  return (
    <div className="min-h-screen bg-slate-100">
      <div
        role="banner"
        className="sticky top-0 z-30 border-b border-amber-300 bg-amber-100 px-4 py-2.5 text-amber-950"
      >
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <strong className="font-bold">
              {tAdmin("admin.funnels.preview.bannerTitle")}
            </strong>{" "}
            <span className="text-amber-900">
              ({tAdmin("admin.funnels.preview.statusLabel")}:{" "}
              {tAdmin(`admin.statuses.${status}`)}) —{" "}
              {tAdmin("admin.funnels.preview.bannerText")}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 font-medium">
            <Link
              href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/content`}
              className="rounded border border-amber-400 bg-white px-2.5 py-1 text-slate-800 hover:bg-amber-50"
            >
              {tAdmin("admin.funnels.preview.backToContent")}
            </Link>
            <Link
              href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/settings`}
              className="rounded border border-amber-400 bg-white px-2.5 py-1 text-slate-800 hover:bg-amber-50"
            >
              {tAdmin("admin.funnels.preview.backToSettings")}
            </Link>
          </div>
        </div>
      </div>

      <FunnelPreviewBody
        funnel={funnel}
        disabledHint={tAdmin("admin.funnels.preview.openFormDisabledHint")}
      />
    </div>
  );
}

export default function AdminFunnelPreviewPage(
  props: AdminFunnelPreviewPageProps,
) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <FunnelPreviewInner params={props.params} />
    </Suspense>
  );
}
