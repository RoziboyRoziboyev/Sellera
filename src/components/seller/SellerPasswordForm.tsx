"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  changeSellerPasswordAction,
  type ChangePasswordState,
} from "@/lib/seller/actions";

export interface SellerPasswordLabels {
  currentLabel: string;
  newLabel: string;
  confirmLabel: string;
  submit: string;
  submitting: string;
}

export function SellerPasswordForm({
  labels,
}: {
  labels: SellerPasswordLabels;
}) {
  const [state, action, pending] = useActionState<ChangePasswordState, FormData>(
    changeSellerPasswordAction,
    {},
  );

  return (
    <form action={action} className="space-y-4">
      {state.error && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {state.error}
        </div>
      )}

      <div className="space-y-1.5">
        <Label htmlFor="currentPassword">{labels.currentLabel}</Label>
        <Input
          id="currentPassword"
          name="currentPassword"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="newPassword">{labels.newLabel}</Label>
        <Input
          id="newPassword"
          name="newPassword"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="confirmPassword">{labels.confirmLabel}</Label>
        <Input
          id="confirmPassword"
          name="confirmPassword"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
        />
      </div>

      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? labels.submitting : labels.submit}
      </Button>
    </form>
  );
}
