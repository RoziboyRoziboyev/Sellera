import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTashkentPeriodStartIso } from "@/lib/admin/stats";
import type { AdminPeriod } from "@/lib/admin/filters";
import { adminDb } from "@/lib/db/admin";
import { isE2EFixturesEnabled } from "@/lib/funnel/fixtures";
import { E2E_SELLER_WORKSPACE_ID } from "@/lib/seller/auth";

export const activities = ["call", "confirm", "cancel", "ship", "deliver", "return"] as const;
type Activity = (typeof activities)[number];
type Entry = { actor: string; order_id: string; type: string; action: string | null };
type Counters = Record<Activity | "orders", Set<string>>;

export function summarizeActivity(events: Entry[]) {
  const people = new Map<string, Counters>();
  for (const entry of events) {
    if (!entry.actor.startsWith("seller:") || !entry.order_id) continue;
    const employee = entry.actor.slice(7).trim();
    const key = activities.find((action) => action === entry.action);
    if (!key || !employee || entry.type !== (key === "call" ? "telegram_action" : "fulfillment")) continue;
    const counters = people.get(employee) ?? {
      orders: new Set<string>(), call: new Set<string>(), confirm: new Set<string>(),
      cancel: new Set<string>(), ship: new Set<string>(), deliver: new Set<string>(), return: new Set<string>(),
    };
    counters.orders.add(entry.order_id);
    counters[key].add(entry.order_id);
    people.set(employee, counters);
  }
  return Array.from(people, ([employee, counters]) => ({
    employee, orders: counters.orders.size,
    counts: activities.map((key) => counters[key].size),
  })).sort((a, b) => b.orders - a.orders || a.employee.localeCompare(b.employee));
}

export async function loadActivity(workspaceId: string, period: AdminPeriod, db?: SupabaseClient) {
  if (!db && isE2EFixturesEnabled() && workspaceId === E2E_SELLER_WORKSPACE_ID &&
      !process.env.NEXT_PUBLIC_SUPABASE_URL && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return summarizeActivity([{ actor: "seller:operator@example.test", order_id: "1", type: "fulfillment", action: "confirm" }]);
  }
  const client = db ?? adminDb();
  const start = getTashkentPeriodStartIso(period);
  const until = new Date().toISOString();
  const entries: Entry[] = [];
  for (let offset = 0; offset < 10000; offset += 500) {
    const { data, error } = await client.from("order_events")
      .select("actor,order_id,type,action:data->>action")
      .eq("workspace_id", workspaceId).like("actor", "seller:%")
      .in("type", ["fulfillment", "telegram_action"])
      .gte("created_at", start).lt("created_at", until)
      .order("id", { ascending: true }).range(offset, offset + 499);
    if (error || !data) return null;
    entries.push(...data as Entry[]);
    if (data.length < 500) return summarizeActivity(entries);
  }
  return null;
}
