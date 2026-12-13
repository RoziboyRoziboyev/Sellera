import { Suspense } from "react";
import Link from "next/link";
import { connection } from "next/server";
import { AdminPageSkeleton, AdminShell } from "@/components/admin/AdminShell";
import { SellerCreateForm } from "@/components/admin/SellerCreateForm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tAdmin } from "@/lib/admin/i18n";
import { requireAdmin } from "@/lib/admin/require-admin";

async function SellerNewContent() {
  await connection();
  const admin = await requireAdmin({ allowE2EFixtureReadOnly: true });

  return (
    <AdminShell activeNav="sellers" adminEmail={admin.email}>
      <div className="mb-3">
        <Link
          href="/admin/sellers"
          className="text-sm font-medium text-emerald-700 hover:underline"
        >
          {tAdmin("admin.sellers.new.backToList")}
        </Link>
      </div>

      <Card className="mx-auto max-w-xl bg-white">
        <CardHeader>
          <CardTitle className="text-lg">
            <h1>{tAdmin("admin.sellers.new.title")}</h1>
          </CardTitle>
          <p className="text-sm text-slate-500">
            {tAdmin("admin.sellers.new.subtitle")}
          </p>
        </CardHeader>
        <CardContent>
          <SellerCreateForm
            labels={{
              nameLabel: tAdmin("admin.sellers.new.nameLabel"),
              namePlaceholder: tAdmin("admin.sellers.new.namePlaceholder"),
              slugLabel: tAdmin("admin.sellers.new.slugLabel"),
              slugPlaceholder: tAdmin("admin.sellers.new.slugPlaceholder"),
              slugHint: tAdmin("admin.sellers.new.slugHint"),
              submit: tAdmin("admin.sellers.new.submit"),
              saving: tAdmin("admin.sellers.new.saving"),
            }}
          />
        </CardContent>
      </Card>
    </AdminShell>
  );
}

export default function AdminSellerNewPage() {
  return (
    <Suspense fallback={<AdminPageSkeleton />}>
      <SellerNewContent />
    </Suspense>
  );
}
