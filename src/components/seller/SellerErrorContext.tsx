"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface SellerErrorLabels {
  generic: string;
  retry: string;
  backToOverview: string;
}

const SellerErrorContext = createContext<SellerErrorLabels | null>(null);

export function SellerErrorProvider({
  labels,
  children,
}: {
  labels: SellerErrorLabels;
  children: ReactNode;
}) {
  return (
    <SellerErrorContext.Provider value={labels}>
      {children}
    </SellerErrorContext.Provider>
  );
}

export function useSellerErrorLabels(): SellerErrorLabels {
  const ctx = useContext(SellerErrorContext);
  if (ctx) return ctx;
  return {
    generic: "Ma'lumotni yuklab bo'lmadi, qayta urinib ko'ring",
    retry: "Qayta urinish",
    backToOverview: "Umumiy ko'rinishga qaytish",
  };
}
