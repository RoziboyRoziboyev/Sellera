import { fromSoum } from "@/lib/money";

export function readCost(input: string): bigint | null {
  const digits = input.replace(/[ \u00a0\u202f]/g, "");
  return /^\d{1,16}$/.test(digits) ? fromSoum(digits) : null;
}

export function calculateCosts(
  row: { leads: number; confirmed: number; delivered: number; deliveredTiyin: bigint },
  spend: bigint | null,
  goods: bigint | null,
  shipping: bigint | null,
) {
  function average(count: number) {
    if (spend === null || !count) return null;
    const denominator = BigInt(count);
    return (spend + denominator / 2n) / denominator;
  }
  return {
    lead: average(row.leads),
    confirmation: average(row.confirmed),
    delivery: average(row.delivered),
    roasHundredths: spend ? (row.deliveredTiyin * 100n + spend / 2n) / spend : null,
    balance: spend === null || goods === null || shipping === null
      ? null : row.deliveredTiyin - spend - goods - shipping,
  };
}
