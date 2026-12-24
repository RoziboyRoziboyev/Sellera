import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface OrderAgentCallSummary {
  id: string;
  kind: string;
  attempt: number;
  state: string;
  endReason: string | null;
  outcome: string | null;
  errorCode: string | null;
  durationSeconds: number | null;
  decision: string | null;
  heardAddress: string | null;
  heardNote: string | null;
  callbackText: string | null;
}

export interface OrderAgentCardLabels {
  title: string;
  hint: string;
  stateLabel: string;
  attemptLabel: string;
  decisionLabel: string;
  durationLabel: string;
  heardAddressLabel: string;
  heardNoteLabel: string;
  callbackTextLabel: string;
  stateValues: Record<string, string>;
  decisionValues: Record<string, string>;
}

export function OrderAgentCard({
  agentCall,
  labels,
}: {
  agentCall: OrderAgentCallSummary;
  labels: OrderAgentCardLabels;
}) {
  return (
    <Card className="mt-4 bg-white">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{labels.title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          {labels.hint}
        </p>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-slate-500">{labels.stateLabel}</span>
          <span className="font-medium">
            {labels.stateValues[agentCall.state] ?? agentCall.state}
          </span>
        </div>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-slate-500">{labels.attemptLabel}</span>
          <span className="tabular-nums">{agentCall.attempt}/2</span>
        </div>
        {agentCall.decision ? (
          <div className="flex flex-wrap justify-between gap-2">
            <span className="text-slate-500">{labels.decisionLabel}</span>
            <span className="font-medium text-emerald-700">
              {labels.decisionValues[agentCall.decision] ?? agentCall.decision}
            </span>
          </div>
        ) : null}
        {agentCall.durationSeconds != null ? (
          <div className="flex flex-wrap justify-between gap-2">
            <span className="text-slate-500">{labels.durationLabel}</span>
            <span className="tabular-nums">{agentCall.durationSeconds} s</span>
          </div>
        ) : null}
        {agentCall.heardAddress ? (
          <div className="break-words border-t border-slate-100 pt-2">
            <div className="text-xs text-slate-500">
              {labels.heardAddressLabel}
            </div>
            <div className="mt-0.5 font-medium text-slate-900">
              {agentCall.heardAddress}
            </div>
          </div>
        ) : null}
        {agentCall.heardNote ? (
          <div className="break-words border-t border-slate-100 pt-2">
            <div className="text-xs text-slate-500">{labels.heardNoteLabel}</div>
            <div className="mt-0.5 text-slate-800">{agentCall.heardNote}</div>
          </div>
        ) : null}
        {agentCall.callbackText ? (
          <div className="break-words border-t border-slate-100 pt-2">
            <div className="text-xs text-slate-500">
              {labels.callbackTextLabel}
            </div>
            <div className="mt-0.5 text-slate-800">
              {agentCall.callbackText}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
