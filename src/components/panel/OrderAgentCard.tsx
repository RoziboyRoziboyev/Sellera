import type { AgentCallView } from "@/lib/agent/call-view";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export interface OrderAgentCardLabels {
  title: string;
  hint: string;
  attemptLabel: string;
  durationLabel: string;
  heardAddressLabel: string;
  heardNoteLabel: string;
  callbackTextLabel: string;
  transcriptLabel: string;
  transcriptAgent: string;
  transcriptCustomer: string;
}

export function OrderAgentCard({
  agentCall,
  labels,
}: {
  agentCall: AgentCallView;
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
        <p className="font-medium text-slate-900">{agentCall.summary}</p>
        <div className="flex flex-wrap justify-between gap-2">
          <span className="text-slate-500">{labels.attemptLabel}</span>
          <span className="tabular-nums">{agentCall.attempt}/2</span>
        </div>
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
        {agentCall.transcript && agentCall.transcript.length > 0 ? (
          <details className="border-t border-slate-100 pt-2">
            <summary className="cursor-pointer text-sm font-medium text-slate-700">
              {labels.transcriptLabel}
            </summary>
            <div className="mt-2 max-h-80 space-y-1.5 overflow-y-auto break-words">
              {agentCall.transcript.map((turn, index) => (
                <p key={index}>
                  <span className="text-slate-500">
                    {turn.role === "agent" ? labels.transcriptAgent : labels.transcriptCustomer}:
                  </span>{" "}
                  {turn.text}
                </p>
              ))}
            </div>
          </details>
        ) : null}
      </CardContent>
    </Card>
  );
}
