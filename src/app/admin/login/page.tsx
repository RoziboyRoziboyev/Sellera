import { AdminLoginForm } from "@/components/admin/AdminLoginForm";
import { tAdmin } from "@/lib/admin/i18n";

export default function AdminLoginPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center px-4 py-8">
      <div className="mb-4 text-center">
        <span className="text-sm font-semibold text-emerald-700">
          {tAdmin("admin.brand")}
        </span>
      </div>
      <AdminLoginForm
        labels={{
          title: tAdmin("admin.login.title"),
          subtitle: tAdmin("admin.login.subtitle"),
          emailLabel: tAdmin("admin.login.emailLabel"),
          emailPlaceholder: tAdmin("admin.login.emailPlaceholder"),
          passwordLabel: tAdmin("admin.login.passwordLabel"),
          passwordPlaceholder: tAdmin("admin.login.passwordPlaceholder"),
          submit: tAdmin("admin.login.submit"),
          submitting: tAdmin("admin.login.submitting"),
          invalidCredentials: tAdmin("admin.login.invalidCredentials"),
          genericError: tAdmin("admin.errors.generic"),
        }}
      />
    </main>
  );
}
