import { exportCsv } from "@/lib/analytics/export-csv";
import { DownloadActivity } from "./DownloadActivity";
import { Panel } from "@/components/panel/PanelParts";
import type { AdminPeriod } from "@/lib/admin/filters";
import { activities, loadActivity } from "@/lib/analytics/operator-activity";
import labels from "../../../messages/uz.activity.json";

export async function OperatorActivity({ workspaceId, period }: { workspaceId: string; period: AdminPeriod }) {
  const rows = await loadActivity(workspaceId, period).catch(() => null);
  return (
    <Panel title={labels.title} description={labels.hint}>
      {!rows?.length ? <p className="text-sm text-slate-600">{rows ? labels.empty : labels.unavailable}</p> :
        <>
        <DownloadActivity label={labels.save} period={period} content={exportCsv([
          [labels.employee, labels.orders, ...activities.map((key) => labels[key])],
          ...rows.map((r) => [r.employee, r.orders, ...r.counts]),
        ])} />
        <ul className="divide-y" data-testid="activity">
          {rows.map(({ employee, orders, counts }) => (
            <li key={employee} className="py-3">
              <p className="break-all font-semibold">{employee}</p>
              <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                {(["orders", ...activities] as const).map((key, index) => (
                  <div key={key}>
                    <dt className="text-xs text-slate-600">{labels[key]}</dt>
                    <dd className="font-semibold tabular-nums">{index ? counts[index - 1] : orders}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul></>}
    </Panel>
  );
}
