import { AdminLoginForm } from "@/components/admin/AdminLoginForm";
import { t } from "@/lib/i18n";

export default function AdminLoginPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-4 py-8">
      <div className="mb-4 text-center">
        <span className="text-sm font-semibold text-emerald-700">
          {t("admin.brand")}
        </span>
      </div>
      <AdminLoginForm />
    </main>
  );
}
