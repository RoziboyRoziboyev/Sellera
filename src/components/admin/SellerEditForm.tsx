"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateSellerNameAction } from "@/lib/admin/actions";

export interface SellerEditLabels {
  nameLabel: string;
  saveName: string;
  savingName: string;
  savedName: string;
}

export function SellerEditForm({
  workspaceId,
  slug,
  initialName,
  initialUpdatedAt,
  labels,
}: {
  workspaceId: string;
  slug: string;
  initialName: string;
  initialUpdatedAt: string;
  labels: SellerEditLabels;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState(initialName);
  const [updatedAtOverride, setUpdatedAtOverride] = useState<{
    base: string;
    current: string;
  } | null>(null);
  const expectedUpdatedAt =
    updatedAtOverride && updatedAtOverride.base === initialUpdatedAt
      ? updatedAtOverride.current
      : initialUpdatedAt;
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const res = await updateSellerNameAction({
        workspaceId,
        slug,
        name,
        expectedUpdatedAt,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setUpdatedAtOverride({ base: initialUpdatedAt, current: res.workspace.updatedAt });
      setSaved(true);
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      ) : null}

      {saved ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {labels.savedName}
        </div>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-1.5">
          <Label htmlFor="edit-seller-name">{labels.nameLabel}</Label>
          <Input
            id="edit-seller-name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            minLength={2}
            maxLength={80}
          />
        </div>
        <Button type="submit" disabled={isPending}>
          {isPending ? labels.savingName : labels.saveName}
        </Button>
      </div>
    </form>
  );
}
