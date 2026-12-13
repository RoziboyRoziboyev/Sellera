"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createSellerAction } from "@/lib/admin/actions";

export interface SellerCreateLabels {
  nameLabel: string;
  namePlaceholder: string;
  slugLabel: string;
  slugPlaceholder: string;
  slugHint: string;
  submit: string;
  saving: string;
}

function slugifySuggestion(name: string): string {
  return name
    .toLowerCase()
    .replace(/['"`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
}

export function SellerCreateForm({ labels }: { labels: SellerCreateLabels }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function handleNameChange(value: string) {
    setName(value);
    if (!slugTouched) {
      setSlug(slugifySuggestion(value));
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    startTransition(async () => {
      const res = await createSellerAction({ name, slug });
      if (!res.ok) {
        setError(res.error);
        if (res.fieldErrors) setFieldErrors(res.fieldErrors);
        return;
      }
      router.push(`/admin/sellers/${encodeURIComponent(res.workspace.slug)}`);
    });
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="seller-name">{labels.nameLabel}</Label>
        <Input
          id="seller-name"
          name="name"
          value={name}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder={labels.namePlaceholder}
          required
          minLength={2}
          maxLength={80}
        />
        {fieldErrors.name ? (
          <p className="text-xs text-red-600">{fieldErrors.name}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="seller-slug">{labels.slugLabel}</Label>
        <Input
          id="seller-slug"
          name="slug"
          value={slug}
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(e.target.value.toLowerCase());
          }}
          placeholder={labels.slugPlaceholder}
          required
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          className="font-mono"
        />
        <p className="text-xs text-slate-500">{labels.slugHint}</p>
        {fieldErrors.slug ? (
          <p className="text-xs text-red-600">{fieldErrors.slug}</p>
        ) : null}
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? labels.saving : labels.submit}
      </Button>
    </form>
  );
}
