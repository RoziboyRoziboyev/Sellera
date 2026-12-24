import { Suspense } from "react";
import { connection } from "next/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SellerPasswordForm } from "@/components/seller/SellerPasswordForm";
import { tSeller } from "@/lib/seller/i18n";
import { requireSeller } from "@/lib/seller/require-seller";

async function PasswordContent() {
  await connection();
  const session = await requireSeller({ allowMustChangePassword: true, allowOperator: true });

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">
            {tSeller("seller.password.title")}
          </CardTitle>
          {session.mustChangePassword && (
            <p className="text-sm text-amber-700">
              {tSeller("seller.password.firstLoginHint")}
            </p>
          )}
        </CardHeader>
        <CardContent>
          <SellerPasswordForm
            labels={{
              currentLabel: tSeller("seller.password.currentLabel"),
              newLabel: tSeller("seller.password.newLabel"),
              confirmLabel: tSeller("seller.password.confirmLabel"),
              submit: tSeller("seller.password.submit"),
              submitting: tSeller("seller.password.submitting"),
            }}
          />
        </CardContent>
      </Card>
    </div>
  );
}

export default function KabinetPasswordPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-slate-50" />}>
      <PasswordContent />
    </Suspense>
  );
}
