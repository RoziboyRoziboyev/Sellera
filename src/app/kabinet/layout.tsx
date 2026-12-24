import type { Metadata } from "next";
import { SellerErrorProvider } from "@/components/seller/SellerErrorContext";
import { tSeller } from "@/lib/seller/i18n";

export const metadata: Metadata = {
  title: tSeller("seller.brand"),
  robots: { index: false, follow: false },
};

export default function KabinetLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="panel-theme min-h-screen bg-slate-50 text-slate-900">
      <SellerErrorProvider
        labels={{
          generic: tSeller("seller.errors.generic"),
          retry: tSeller("seller.errors.retry"),
          backToOverview: tSeller("seller.errors.backToOverview"),
        }}
      >
        {children}
      </SellerErrorProvider>
    </div>
  );
}
