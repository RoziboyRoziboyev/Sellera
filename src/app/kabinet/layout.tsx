import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sellera — Sotuvchi kabineti",
  robots: { index: false, follow: false },
};

export default function KabinetLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <div className="min-h-screen bg-slate-50 text-slate-900">{children}</div>;
}
