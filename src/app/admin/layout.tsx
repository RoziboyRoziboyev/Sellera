import type { Metadata } from "next";
import { AdminErrorProvider } from "@/components/admin/AdminErrorContext";
import { tAdmin } from "@/lib/admin/i18n";

export const metadata: Metadata = {
  title: tAdmin("admin.metaTitle"),
  robots: { index: false, follow: false },
};

export default function AdminLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <AdminErrorProvider
        labels={{
          forbiddenTitle: tAdmin("admin.errors.forbiddenTitle"),
          forbidden: tAdmin("admin.errors.forbidden"),
          generic: tAdmin("admin.errors.generic"),
          backToLogin: tAdmin("admin.errors.backToLogin"),
          goToKabinet: tAdmin("admin.errors.goToKabinet"),
        }}
      >
        {children}
      </AdminErrorProvider>
    </div>
  );
}
