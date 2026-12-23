import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { FunnelContentForm } from "@/components/admin/FunnelContentForm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tAdmin } from "@/lib/admin/i18n";
import { getAdminFunnelForEdit } from "@/lib/admin/queries";
import { requireAdmin } from "@/lib/admin/require-admin";

interface AdminFunnelContentPageProps {
  params: Promise<{ slug: string }>;
}

async function FunnelContentEditor({ params }: AdminFunnelContentPageProps) {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });
  const { slug } = await params;

  const funnel = await getAdminFunnelForEdit(slug);
  if (!funnel) {
    notFound();
  }

  return (
    <AdminShell activeNav="sellers" adminEmail={admin.email}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/admin/sellers/${encodeURIComponent(funnel.sellerSlug)}`}
          className="text-sm font-medium text-emerald-700 hover:underline"
        >
          {tAdmin("admin.funnels.content.backToSeller")}
        </Link>

        <div className="flex flex-wrap gap-2 text-xs font-medium">
          <Link
            href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/settings`}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-100"
          >
            {tAdmin("admin.funnels.tabs.settings")}
          </Link>
          <span className="rounded-lg bg-emerald-600 px-3 py-1.5 text-white">
            {tAdmin("admin.funnels.tabs.content")}
          </span>
          <Link
            href={`/admin/funnels/${encodeURIComponent(funnel.slug)}/preview`}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-slate-700 hover:bg-slate-100"
          >
            {tAdmin("admin.funnels.tabs.preview")}
          </Link>
        </div>
      </div>

      <Card className="bg-white">
        <CardHeader>
          <CardTitle className="text-lg">
            <h1>
              {tAdmin("admin.funnels.content.title")} —{" "}
              <span className="font-mono text-base">{funnel.slug}</span>
            </h1>
          </CardTitle>
          <p className="text-xs text-slate-500">
            {funnel.sellerName} ({funnel.sellerSlug})
          </p>
        </CardHeader>
        <CardContent>
          <FunnelContentForm
            workspaceId={funnel.workspaceId}
            funnelId={funnel.id}
            slug={funnel.slug}
            initialUpdatedAt={funnel.updatedAt}
            initialContent={funnel.content}
            initialCountdownEndsAtLocal={funnel.countdownEndsAtLocal}
            labels={{
              generalSection: tAdmin("admin.funnels.content.generalSection"),
              shopNameLabel: tAdmin("admin.funnels.content.shopNameLabel"),
              headlineLabel: tAdmin("admin.funnels.content.headlineLabel"),
              subheadlineLabel: tAdmin("admin.funnels.content.subheadlineLabel"),
              ctaTextLabel: tAdmin("admin.funnels.content.ctaTextLabel"),
              deliveryInfoLabel: tAdmin("admin.funnels.content.deliveryInfoLabel"),
              privacyUrlLabel: tAdmin("admin.funnels.content.privacyUrlLabel"),
              sellerSection: tAdmin("admin.funnels.content.sellerSection"),
              sellerHint: tAdmin("admin.funnels.content.sellerHint"),
              sellerLegalName: tAdmin("admin.funnels.content.sellerLegalName"),
              sellerPhone: tAdmin("admin.funnels.content.sellerPhone"),
              sellerAddress: tAdmin("admin.funnels.content.sellerAddress"),
              sellerEmail: tAdmin("admin.funnels.content.sellerEmail"),
              sellerReturnPolicy: tAdmin("admin.funnels.content.sellerReturnPolicy"),
              sellerReturnPolicyHint: tAdmin("admin.funnels.content.sellerReturnPolicyHint"),
              imagesTitle: tAdmin("admin.funnels.content.imagesTitle"),
              uploadImage: tAdmin("admin.funnels.content.uploadImage"),
              uploadingImage: tAdmin("admin.funnels.content.uploadingImage"),
              uploadHint: tAdmin("admin.funnels.content.uploadHint"),
              addImageUrlLabel: tAdmin("admin.funnels.content.addImageUrlLabel"),
              addImageUrlButton: tAdmin("admin.funnels.content.addImageUrlButton"),
              videoUrlLabel: tAdmin("admin.funnels.content.videoUrlLabel"),
              countdownTitle: tAdmin("admin.funnels.content.countdownTitle"),
              countdownEnabled: tAdmin("admin.funnels.content.countdownEnabled"),
              countdownEndsAt: tAdmin("admin.funnels.content.countdownEndsAt"),
              countdownTzHint: tAdmin("admin.funnels.content.countdownTzHint"),
              stockBadgeTitle: tAdmin("admin.funnels.content.stockBadgeTitle"),
              stockBadgeEnabled: tAdmin("admin.funnels.content.stockBadgeEnabled"),
              benefitsTitle: tAdmin("admin.funnels.content.benefitsTitle"),
              addBenefit: tAdmin("admin.funnels.content.addBenefit"),
              benefitTitle: tAdmin("admin.funnels.content.benefitTitle"),
              benefitText: tAdmin("admin.funnels.content.benefitText"),
              reviewsTitle: tAdmin("admin.funnels.content.reviewsTitle"),
              addReview: tAdmin("admin.funnels.content.addReview"),
              reviewName: tAdmin("admin.funnels.content.reviewName"),
              reviewText: tAdmin("admin.funnels.content.reviewText"),
              reviewImage: tAdmin("admin.funnels.content.reviewImage"),
              reviewUpload: tAdmin("admin.funnels.content.reviewUpload"),
              reviewRating: tAdmin("admin.funnels.content.reviewRating"),
              reviewRatingNone: tAdmin("admin.funnels.content.reviewRatingNone"),
              reviewVerified: tAdmin("admin.funnels.content.reviewVerified"),
              reviewVerifiedHint: tAdmin("admin.funnels.content.reviewVerifiedHint"),
              faqTitle: tAdmin("admin.funnels.content.faqTitle"),
              addFaq: tAdmin("admin.funnels.content.addFaq"),
              faqQuestion: tAdmin("admin.funnels.content.faqQuestion"),
              faqAnswer: tAdmin("admin.funnels.content.faqAnswer"),
              itemUp: tAdmin("admin.funnels.content.itemUp"),
              itemDown: tAdmin("admin.funnels.content.itemDown"),
              itemRemove: tAdmin("admin.funnels.content.itemRemove"),
              saveButton: tAdmin("admin.funnels.content.saveButton"),
              savingButton: tAdmin("admin.funnels.content.savingButton"),
              savedMessage: tAdmin("admin.funnels.content.savedMessage"),
            }}
          />
        </CardContent>
      </Card>
    </AdminShell>
  );
}

export default function AdminFunnelContentPage(props: AdminFunnelContentPageProps) {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <FunnelContentEditor params={props.params} />
    </Suspense>
  );
}
