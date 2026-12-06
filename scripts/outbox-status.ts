import {
  createSupabaseOutboxOpsStore,
  formatAgeSeconds,
} from "../src/lib/outbox/ops";

async function main() {
  const store = createSupabaseOutboxOpsStore();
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
