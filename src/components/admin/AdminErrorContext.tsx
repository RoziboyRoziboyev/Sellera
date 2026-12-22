"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface AdminErrorLabels {
  forbiddenTitle: string;
  forbidden: string;
  generic: string;
  backToLogin: string;
  goToKabinet: string;
}

const AdminErrorContext = createContext<AdminErrorLabels | null>(null);

export function AdminErrorProvider({
  labels,
  children,
}: {
  labels: AdminErrorLabels;
  children: ReactNode;
}) {
  return (
    <AdminErrorContext.Provider value={labels}>
      {children}
    </AdminErrorContext.Provider>
  );
}

export function useAdminErrorLabels(): AdminErrorLabels {
  const ctx = useContext(AdminErrorContext);
  if (ctx) return ctx;
  return {
    forbiddenTitle: "Kirishga ruxsat berilmagan",
    forbidden: "Bu sahifaga kirish huquqingiz yo'q.",
    generic: "Ma'lumotlarni yuklashda xatolik yuz berdi.",
    backToLogin: "Kirish sahifasiga qaytish",
    goToKabinet: "Sotuvchi kabinetiga o'tish",
  };
}
