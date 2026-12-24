import { adminDb } from "@/lib/db/admin";
import { AppError, jsonError, jsonOk } from "@/lib/errors";
import { verifyBearerSecret } from "@/lib/ops/bearer";
import { runAbandon } from "@/lib/orders/abandon";
import {
  runOrderOutboxFastPath,
  runOutboxWorker,
  scheduleAfter,
} from "@/lib/outbox/worker";
import { runPaymentPoll } from "@/lib/payments/poll";

export const maxDuration = 60;

function verifyCronSecret(request: Request): boolean {
  return verifyBearerSecret(request, process.env.CRON_SECRET);
}

/**
 * POST /api/cron/[job]
 * Authorization: Bearer <CRON_SECRET>
 * Mavjud vazifalar: outbox, abandon, payment-poll, ops-alerts, daily-digest, rate-limits-cleanup, telegram-updates-cleanup
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ job: string }> },
): Promise<Response> {
  try {
    if (!verifyCronSecret(request)) {
      throw new AppError("UNAUTHORIZED", "Cron avtorizatsiyasi noto'g'ri");
    }

    const { job } = await context.params;

    if (job === "outbox") {
      const stats = await runOutboxWorker({ maxDurationMs: 50_000 });
      return jsonOk({ job, ...stats });
    }

    if (job === "abandon") {
      // Production'da doim hozirgi vaqt ishlatiladi (so'rovdagi vaqt parametrlari e'tiborsiz).
      const res = await runAbandon();
      for (const orderId of res.orderIds) {
        scheduleAfter(() => runOrderOutboxFastPath(orderId));
      }
      return jsonOk({ abandoned: res.abandoned });
    }

    if (job === "payment-poll") {
      const stats = await runPaymentPoll();
      return jsonOk({ job, ...stats });
    }

    if (job === "ops-alerts") {
      const db = adminDb();
      const { data, error } = await db.rpc("enqueue_ops_alerts", {
        p_limit: 20,
      });
      if (error) {
        throw new AppError(
          "INTERNAL",
          "Ops ogohlantirishlarni navbatga qo'yish xatosi",
          error.message,
        );
      }
      return jsonOk({ job, enqueued: Number(data ?? 0) });
    }

    if (job === "daily-digest") {
      const db = adminDb();
      // Muddat eslatmasi alohida: uning xatosi kunlik xulosani to'xtatmaydi
      let reminders: number | null = null;
      try {
        const res = await db.rpc("enqueue_access_reminders");
        if (res.error) throw new Error(res.error.message);
        reminders = Number(res.data ?? 0);
      } catch (err) {
        console.error(
          "[cron:daily-digest] muddat eslatmasi xatosi:",
          err instanceof Error ? err.message : "Noma'lum xato",
        );
      }
      const { data, error } = await db.rpc("enqueue_daily_digests");
      if (error) {
        throw new AppError(
          "INTERNAL",
          "Kunlik xulosani navbatga qo'yish xatosi",
          error.message,
        );
      }
      return jsonOk({ job, enqueued: Number(data ?? 0), reminders });
    }

    if (job === "rate-limits-cleanup") {
      const db = adminDb();
      const { data, error } = await db.rpc("rate_limits_cleanup");
      if (error) {
        throw new AppError("INTERNAL", "Rate limit tozalash xatosi", error.message);
      }
      return jsonOk({ job, deleted: Number(data ?? 0) });
    }

    if (job === "telegram-updates-cleanup") {
      const db = adminDb();
      const { data, error } = await db.rpc("telegram_updates_cleanup");
      if (error) {
        throw new AppError(
          "INTERNAL",
          "Telegram updates tozalash xatosi",
          error.message,
        );
      }
      return jsonOk({ job, deleted: Number(data ?? 0) });
    }

    throw new AppError("NOT_FOUND", `Noma'lum cron vazifasi: ${job}`);
  } catch (err) {
    return jsonError(err);
  }
}
