import { adminDb } from "@/lib/db/admin";
import { AppError, jsonError, jsonOk } from "@/lib/errors";
import {
  isE2EFixturesEnabled,
  markE2EFixtureCheckoutOpened,
} from "@/lib/funnel/fixtures";
import { t } from "@/lib/i18n";
import { getOrderByToken } from "@/lib/orders/by-token";
import { assertTransition } from "@/lib/orders/transitions";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";

/**
 * POST /api/v1/orders/{token}/checkout-opened
 * Javob: { ok: true, data: { eventId: "<order_id>:InitiateCheckout" } }
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  try {
    const { token } = await context.params;
    const order = await getOrderByToken(token);

    if (
      order.stage === "lead_captured" ||
      order.stage === "abandoned" ||
      order.stage === "payment_started"
    ) {
      assertTransition("stage", order.stage, "checkout_opened");

      if (order.isFixture && isE2EFixturesEnabled()) {
        markE2EFixtureCheckoutOpened(order.publicToken);
      } else {
        const db = adminDb();
        const { error } = await db.rpc("mark_checkout_opened", {
          p_workspace_id: order.workspaceId,
          p_order_id: order.id,
        });

        if (error) {
          if (error.message.includes("ORDER_NOT_FOUND")) {
            throw new AppError("NOT_FOUND", t("errors.notFound"));
          }
          throw new AppError("INTERNAL", t("errors.generic"), error.message);
        }
        scheduleAfter(() => runOrderOutboxFastPath(order.id));
      }
    }

    return jsonOk({
      eventId: `${order.id}:InitiateCheckout`,
    });
  } catch (err) {
    return jsonError(err);
  }
}
