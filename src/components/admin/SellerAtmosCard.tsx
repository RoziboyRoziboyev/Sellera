import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface SellerAtmosLabels {
  title: string;
  readOnlyTag: string;
  statusLabel: string;
  statusConnected: string;
  statusNotConnected: string;
  statusMock: string;
  statusDisabled: string;
  statusError: string;
  storeIdLabel: string;
  note: string;
}

export function SellerAtmosCard({
  status,
  testMode,
  storeIdLast4,
  labels,
}: {
  status: string;
  testMode: boolean;
  storeIdLast4: string | null;
  labels: SellerAtmosLabels;
}) {
  let statusText = labels.statusNotConnected;
  let badgeClass = "bg-slate-100 text-slate-600";

  if (status === "connected" && testMode) {
    statusText = labels.statusMock;
    badgeClass = "bg-amber-100 text-amber-800";
  } else if (status === "connected") {
    statusText = labels.statusConnected;
    badgeClass = "bg-emerald-100 text-emerald-800";
  } else if (status === "disabled") {
    statusText = labels.statusDisabled;
  } else if (status === "error") {
    statusText = labels.statusError;
    badgeClass = "bg-red-100 text-red-700";
  }

  return (
    <Card className="bg-white">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">{labels.title}</CardTitle>
        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
          {labels.readOnlyTag}
        </span>
      </CardHeader>
      <CardContent className="space-y-2 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <span className="text-slate-500">{labels.statusLabel}: </span>
            <span
              className={`inline-block rounded-full px-2 py-0.5 font-medium ${badgeClass}`}
            >
              {statusText}
            </span>
          </div>
          <div>
            <span className="text-slate-500">{labels.storeIdLabel}: </span>
            <span className="font-mono text-slate-800">
              {storeIdLast4 ? `••••${storeIdLast4}` : "—"}
            </span>
          </div>
        </div>
        <p className="text-slate-500">{labels.note}</p>
      </CardContent>
    </Card>
  );
}
