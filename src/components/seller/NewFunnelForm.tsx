"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { format as formatMoney, fromSoum } from "@/lib/money";
import { createSellerFunnelAction } from "@/lib/seller/funnel-actions";

export function NewFunnelForm({
  labels,
}: {
  labels: {
    name: string;
    namePlaceholder: string;
    price: string;
    delivery: string;
    deliveryHint: string;
    submit: string;
    submitting: string;
    networkError: string;
    priceShown: string;
  };
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [delivery, setDelivery] = useState("0");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="max-w-lg space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        startTransition(async () => {
          try {
            const res = await createSellerFunnelAction({
              productName: name,
              priceSoum: Number(price),
              deliveryFeeSoum: Number(delivery || 0),
            });
            if (res.ok) router.push(`/kabinet/voronkalar/${encodeURIComponent(res.slug)}`);
            else setError(res.error);
          } catch {
            setError(labels.networkError);
          }
        });
      }}
    >
      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="new-name">{labels.name}</Label>
        <Input
          id="new-name"
          required
          minLength={2}
          maxLength={120}
          placeholder={labels.namePlaceholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-11 text-base"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="new-price">{labels.price}</Label>
          <Input
            id="new-price"
            required
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            placeholder="199000"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="h-11 text-base tabular-nums"
          />
          {/* Bitta nol kam yoki ko'p yozilgani shu yerda ko'rinadi */}
          {/^[1-9]\d{0,11}$/.test(price) ? (
            <p className="text-sm text-slate-600">
              {labels.priceShown.replace("{price}", formatMoney(fromSoum(price)))}
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="new-delivery">{labels.delivery}</Label>
          <Input
            id="new-delivery"
            required
            type="number"
            inputMode="numeric"
            min={0}
            step={1}
            value={delivery}
            onChange={(e) => setDelivery(e.target.value)}
            className="h-11 text-base tabular-nums"
          />
          <p className="text-xs text-slate-500">{labels.deliveryHint}</p>
        </div>
      </div>
      <Button type="submit" disabled={pending} className="h-11 w-full text-base sm:w-auto sm:px-6">
        {pending ? labels.submitting : labels.submit}
      </Button>
    </form>
  );
}
