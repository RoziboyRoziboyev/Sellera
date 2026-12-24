"use client";

import { useState, useTransition, type FormEvent } from "react";
import { Check, Copy, KeyRound, Trash2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface MemberRow {
  userId: string;
  email: string;
  mustChangePassword: boolean;
  createdAt: string;
  /** Egasi yoki operator (faqat asoschi panelida) */
  roleLabel?: string;
}

type IssuedResult =
  | { ok: true; userId: string; email: string; temporaryPassword: string }
  | { ok: false; error: string };

export interface MembersCardActions {
  add: (email: string) => Promise<IssuedResult>;
  reset: (userId: string) => Promise<IssuedResult>;
  remove: (userId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

export interface MembersCardLabels {
  title: string;
  description: string;
  emailLabel: string;
  emailPlaceholder: string;
  addButton: string;
  addingButton: string;
  empty: string;
  mustChangeBadge: string;
  activeBadge: string;
  resetButton: string;
  removeButton: string;
  removeConfirm: string;
  tempPasswordTitle: string;
  tempPasswordWarning: string;
  copyButton: string;
  copiedButton: string;
}

export function MembersCard({
  actions,
  initialMembers,
  newMemberRoleLabel,
  networkError,
  labels,
}: {
  actions: MembersCardActions;
  newMemberRoleLabel?: string;
  networkError: string;
  initialMembers: MemberRow[];
  labels: MembersCardLabels;
}) {
  const [members, setMembers] = useState<MemberRow[]>(initialMembers);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  const offline = () => ({ ok: false as const, error: networkError });

  function onAdd(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setIssued(null);
    setCopied(false);

    startTransition(async () => {
      const res = await actions.add(email).catch(offline);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMembers((prev) => [
        {
          userId: res.userId,
          email: res.email,
          mustChangePassword: true,
          createdAt: new Date().toISOString(),
          roleLabel: newMemberRoleLabel,
        },
        ...prev.filter((m) => m.userId !== res.userId),
      ]);
      setEmail("");
      setIssued({ email: res.email, password: res.temporaryPassword });
    });
  }

  function onResetPassword(userId: string) {
    setError(null);
    setIssued(null);
    setCopied(false);

    startTransition(async () => {
      const res = await actions.reset(userId).catch(offline);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMembers((prev) =>
        prev.map((m) =>
          m.userId === userId ? { ...m, mustChangePassword: true } : m,
        ),
      );
      setIssued({ email: res.email, password: res.temporaryPassword });
    });
  }

  function onRemove(member: MemberRow) {
    if (
      !window.confirm(labels.removeConfirm.replace("{email}", member.email))
    ) {
      return;
    }
    setError(null);
    setIssued(null);

    startTransition(async () => {
      const res = await actions.remove(member.userId).catch(offline);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMembers((prev) => prev.filter((m) => m.userId !== member.userId));
    });
  }

  async function onCopyPassword() {
    if (!issued) return;
    await navigator.clipboard.writeText(issued.password);
    setCopied(true);
  }

  return (
    <Card className="bg-white">
      <CardHeader>
        <CardTitle className="text-base">{labels.title}</CardTitle>
        <p className="text-xs text-slate-500">{labels.description}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        {issued && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
            <p className="text-xs font-semibold text-amber-900">
              {labels.tempPasswordTitle} ({issued.email})
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded bg-white px-2.5 py-1.5 font-mono text-sm font-semibold text-slate-900 border border-amber-200">
                {issued.password}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onCopyPassword}
              >
                {copied ? (
                  <>
                    <Check className="mr-1 h-3.5 w-3.5" />
                    {labels.copiedButton}
                  </>
                ) : (
                  <>
                    <Copy className="mr-1 h-3.5 w-3.5" />
                    {labels.copyButton}
                  </>
                )}
              </Button>
            </div>
            <p className="text-xs text-amber-800">{labels.tempPasswordWarning}</p>
          </div>
        )}

        <form onSubmit={onAdd} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1">
            <Label htmlFor="member-email">{labels.emailLabel}</Label>
            <Input
              id="member-email"
              type="email"
              required
              placeholder={labels.emailPlaceholder}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={pending}>
            <UserPlus className="mr-1.5 h-4 w-4" />
            {pending ? labels.addingButton : labels.addButton}
          </Button>
        </form>

        {members.length === 0 ? (
          <p className="text-sm text-slate-500">{labels.empty}</p>
        ) : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {members.map((m) => (
              <li
                key={m.userId}
                className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="truncate text-sm font-medium text-slate-900">
                    {m.email}
                  </span>
                  {m.roleLabel ? (
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                      {m.roleLabel}
                    </span>
                  ) : null}
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${
                      m.mustChangePassword
                        ? "bg-amber-100 text-amber-800"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {m.mustChangePassword
                      ? labels.mustChangeBadge
                      : labels.activeBadge}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => onResetPassword(m.userId)}
                  >
                    <KeyRound className="mr-1 h-3.5 w-3.5" />
                    {labels.resetButton}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => onRemove(m)}
                  >
                    <Trash2 className="mr-1 h-3.5 w-3.5 text-red-600" />
                    {labels.removeButton}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
