import { Suspense } from "react";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { PrivacyEraseForm } from "@/components/admin/PrivacyEraseForm";
import { tAdmin } from "@/lib/admin/i18n";
import { requireAdmin } from "@/lib/admin/require-admin";

async function PrivacyContent() {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });

  return (
    <AdminShell activeNav="privacy" adminEmail={admin.email}>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
        {tAdmin("admin.privacy.title")}
      </h1>
      <p className="mt-1 text-sm text-slate-500">
        {tAdmin("admin.privacy.subtitle")}
      </p>

      <div className="mt-4 max-w-2xl">
        <PrivacyEraseForm
          labels={{
            warning: tAdmin("admin.privacy.warning"),
            phoneLabel: tAdmin("admin.privacy.phoneLabel"),
            phonePlaceholder: tAdmin("admin.privacy.phonePlaceholder"),
            previewButton: tAdmin("admin.privacy.previewButton"),
            previewingButton: tAdmin("admin.privacy.previewingButton"),
            invalidPhone: tAdmin("admin.privacy.invalidPhone"),
            notFound: tAdmin("admin.privacy.notFound"),
            previewSummary: tAdmin("admin.privacy.previewSummary"),
            blockedMessage: tAdmin("admin.privacy.blockedMessage"),
            confirmLabel: tAdmin("admin.privacy.confirmLabel"),
            confirmPlaceholder: tAdmin("admin.privacy.confirmPlaceholder"),
            confirmMismatch: tAdmin("admin.privacy.confirmMismatch"),
            executeButton: tAdmin("admin.privacy.executeButton"),
            executingButton: tAdmin("admin.privacy.executingButton"),
            doneSummary: tAdmin("admin.privacy.doneSummary"),
            resetButton: tAdmin("admin.privacy.resetButton"),
          }}
        />
      </div>
    </AdminShell>
  );
}

export default function AdminPrivacyPage() {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <PrivacyContent />
    </Suspense>
  );
}
