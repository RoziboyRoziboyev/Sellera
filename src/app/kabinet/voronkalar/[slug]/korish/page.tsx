import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FunnelPreviewBody } from "@/components/panel/FunnelPreviewBody";
import { getSellerFunnelForPreview } from "@/lib/seller/editor-queries";
import { tSeller } from "@/lib/seller/i18n";
import { requireSeller } from "@/lib/seller/require-seller";

interface PreviewPageProps {
  params: Promise<{ slug: string }>;
}

async function PreviewContent({ params }: PreviewPageProps) {
  await connection();
  const session = await requireSeller({ allowE2EFixtureReadOnly: true });
  const { slug } = await params;
  const preview = await getSellerFunnelForPreview(session.workspaceId, slug);
  if (!preview) notFound();

  return (
    <div className="min-h-screen bg-slate-100">
      <div className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-100 px-4 py-2.5 text-sm text-amber-950">
        <span>{tSeller("seller.editor.previewBanner")}</span>
        <Link
          href={`/kabinet/voronkalar/${encodeURIComponent(slug)}`}
          className="font-semibold underline underline-offset-2"
        >
          {tSeller("seller.editor.backToEdit")}
        </Link>
      </div>
      <FunnelPreviewBody
        funnel={preview.funnelData}
        disabledHint={tSeller("seller.editor.previewFormHint")}
      />
    </div>
  );
}

export default function KabinetFunnelPreviewPage({ params }: PreviewPageProps) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-100" />}>
      <PreviewContent params={params} />
    </Suspense>
  );
}
