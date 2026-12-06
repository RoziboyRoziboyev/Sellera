import { z, ZodError } from "zod";
import { adminDb } from "@/lib/db/admin";
import { AppError, jsonError, jsonOk } from "@/lib/errors";
import {
  isE2EFixturesEnabled,
  placeE2EFixtureCodOrder,
} from "@/lib/funnel/fixtures";
import { t } from "@/lib/i18n";
import { getOrderByToken } from "@/lib/orders/by-token";
import { parseOrderRequestJson } from "@/lib/orders/create";
import { calculateOrderPricing } from "@/lib/orders/pricing";
import { assertTransition, InvalidTransitionError } from "@/lib/orders/transitions";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";

const addressSchema = z.object({
  region: z.string().trim().min(2, "Viloyatni tanlang").max(120),
  district: z.string().trim().min(2, "Tumanni tanlang").max(120),
  address: z.string().trim().min(3, "Manzilni kiriting").max(500),
  comment: z.string().trim().max(500).optional(),
});

const payBodySchema = z.object({
  method: z.enum(["atmos_full", "atmos_prepay", "cod"]),
  address: addressSchema.optional(),
});

/**
 * POST /api/v1/orders/{token}/pay
 * M3 da faqat COD faol; atmos_* usullari M5 gacha PAYMENT_METHOD_DISABLED (422) qaytaradi.
 * Narx har doim serverda pricing.ts orqali bazadagi offer + payment_settings dan qayta hisoblanadi.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  try {
    const { token } = await context.params;
    const rawBody = await parseOrderRequestJson(request);

    let parsed: z.infer<typeof payBodySchema>;
    try {
      parsed = payBodySchema.parse(rawBody);
    } catch (err) {
      if (err instanceof ZodError) {
        throw new AppError(
          "VALIDATION",
          err.issues[0]?.message ?? "Kiritilgan ma'lumotlar noto'g'ri",
        );
      }
      throw err;
    }

    const order = await getOrderByToken(token);

    // 1. Narx va usul ruxsatini serverda qayta hisoblash (brauzer summasi e'tiborsiz)
    const pricing = calculateOrderPricing({
      offer: {
        priceTiyin: order.offer.priceTiyin,
        quantity: order.offer.quantity,
      },
      deliveryFeeTiyin: order.funnel.deliveryFeeTiyin,
      paymentSettings: order.funnel.paymentSettings,
      method: parsed.method,
    });

    // 2. Atmos usullari M5 da ulanadi
    if (parsed.method === "atmos_full" || parsed.method === "atmos_prepay") {
      throw new AppError("PAYMENT_METHOD_DISABLED", t("checkout.comingSoon"));
    }

    // 3. COD uchun manzil majburiy
    const addr = parsed.address;
    if (!addr) {
      throw new AppError("VALIDATION", t("checkout.addressRequired"));
    }

    // 4. Idempotentlik: allaqachon COD sifatida joylashtirilgan bo'lsa
    if (order.stage === "placed" && order.paymentMethod === "cod") {
      return jsonOk({ placed: true });
    }

    // 5. Holat mashinasi tekshiruvi (RPC dan oldin transitions.ts orqali)
    if (order.stage === "abandoned") {
      assertTransition("stage", "abandoned", "checkout_opened");
      assertTransition("stage", "checkout_opened", "placed");
    } else {
      assertTransition("stage", order.stage, "placed");
    }

    const comment = addr.comment?.trim() ? addr.comment.trim() : null;

    if (order.isFixture && isE2EFixturesEnabled()) {
      placeE2EFixtureCodOrder(order.publicToken, {
        region: addr.region,
        district: addr.district,
        address: addr.address,
        comment,
        discountTiyin: pricing.discount,
        deliveryFeeTiyin: pricing.delivery,
        totalTiyin: pricing.total,
      });
      scheduleAfter(() => runOrderOutboxFastPath(order.id));
      return jsonOk({ placed: true });
    }

    const db = adminDb();
    const { error } = await db.rpc("place_cod_order", {
      p_workspace_id: order.workspaceId,
      p_order_id: order.id,
      p_region: addr.region,
      p_district: addr.district,
      p_address: addr.address,
      p_comment: comment,
      p_discount_tiyin: pricing.discount.toString(),
      p_delivery_fee_tiyin: pricing.delivery.toString(),
      p_total_tiyin: pricing.total.toString(),
    });

    if (error) {
      if (error.message.includes("ORDER_NOT_FOUND")) {
        throw new AppError("NOT_FOUND", t("errors.notFound"));
      }
      if (error.message.includes("INVALID_TRANSITION")) {
        throw new InvalidTransitionError("stage", order.stage, "placed");
      }
      throw new AppError("INTERNAL", t("errors.generic"), error.message);
    }

    scheduleAfter(() => runOrderOutboxFastPath(order.id));
    return jsonOk({ placed: true });
  } catch (err) {
    return jsonError(err);
  }
}
