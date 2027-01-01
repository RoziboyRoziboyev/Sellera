"use client";

export function DownloadActivity({ label, content, period }: {
  label: string; content: string; period: string;
}) {
  return (
    <button type="button" className="min-h-11 text-sm font-semibold text-emerald-800 underline"
      onClick={() => {
        const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "sellera-operators-" + period + ".csv";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }}>{label}</button>
  );
}
