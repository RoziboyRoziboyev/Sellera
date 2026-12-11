import { createClient } from "@supabase/supabase-js";
import {
  createSupabaseOutboxOpsStore,
  formatAgeSeconds,
} from "../src/lib/outbox/ops";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL va SUPABASE_SERVICE_ROLE_KEY muhit o'zgaruvchilari kerak",
    );
  }
  const db = createClient(url, key, { auth: { persistSession: false } });
  const store = createSupabaseOutboxOpsStore(db);
  const rows = await store.getStatusSummary();

  if (rows.length === 0) {
    console.log("Outbox bo'sh.");
    return;
  }

  console.log("TOPIC                | STATUS     | SONI | ENG ESKI PENDING");
  console.log("---------------------+------------+------+-----------------");
  for (const row of rows) {
    const topic = row.topic.padEnd(20);
    const status = row.status.padEnd(10);
    const count = String(row.row_count).padStart(4);
    const age = formatAgeSeconds(row.oldest_pending_age_sec);
    console.log(`${topic} | ${status} | ${count} | ${age}`);
  }
}

main().catch((err) => {
  console.error("❌", err instanceof Error ? err.message : err);
  process.exit(1);
});
