import {
  createSupabaseOutboxOpsStore,
  parseRequeueArgs,
  runOutboxRequeue,
} from "../src/lib/outbox/ops";

async function main() {
  const opts = parseRequeueArgs(process.argv.slice(2));
  const store = createSupabaseOutboxOpsStore();
  const res = await runOutboxRequeue(store, opts);

  console.log(
    res.mode === "apply"
      ? "✅ Rejim: APPLY (bazaga yozildi)"
      : "🔎 Rejim: DRY-RUN (faqat ko'rish; bajarish uchun --apply qo'shing)",
  );

  if (res.crmSkippedNote) {
    console.log("ℹ️  crm.* yozuvlar e'tibordan chetda qoldirildi (--include-crm berilmagan).");
  }

  if (res.rows.length === 0) {
    console.log("Mos keladigan dead yozuv topilmadi.");
    return;
  }

  console.log(`Topilgan yozuvlar: ${res.rows.length}`);
  for (const row of res.rows) {
    const err = row.last_error ? row.last_error.slice(0, 80) : "-";
    console.log(
      `  #${row.id} | ${row.topic} | order=${row.order_id ?? "-"} | attempts=${row.attempts} | ${err}`,
    );
  }
}

main().catch((err) => {
  console.error("❌", err instanceof Error ? err.message : err);
  process.exit(1);
});
