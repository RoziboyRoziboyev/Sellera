import { z, ZodError } from "zod";
import { adminDb } from "@/lib/db/admin";
import { AppError, jsonError, jsonOk } from "@/lib/errors";
import {
  isE2EFixtureAtmosConnected,
  isE2EFixturesEnabled,
  placeE2EFixtureCodOrder,
  startE2EFixtureAtmosPayment,
} from "@/lib/funnel/fixtures";
import { t } from "@/lib/i18n";
import { getOrderByToken } from "@/lib/orders/by-token";
import { parseOrderRequestJson } from "@/lib/orders/create";
import { calculateOrderPricing } from "@/lib/orders/pricing";
import { assertTransition, InvalidTransitionError } from "@/lib/orders/transitions";
import { runOrderOutboxFastPath, scheduleAfter } from "@/lib/outbox/worker";
import {
  buildAtmosOfdItems,
  createAtmosProvider,
  loadAtmosProviderContext,
} from "@/lib/payments/atmos";

const addressSchema = z.object({
  region: z.string().trim().min(2, "Viloyatni tanlang").max(120),
  district: z.string().trim().min(2, "Tumanni tanlang").max(120),
  address: z.string().trim().max(500).optional(),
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

    // 1. Narx va usul ruxsatini serverda qayta hisoblash (qotirilgan lid qiymatlaridan, brauzer summasi e'tiborsiz)
    const pricing = calculateOrderPricing({
      offer: {
        priceTiyin: order.frozen.subtotalTiyin,
        quantity: order.frozen.quantity,
      },
      deliveryFeeTiyin: order.frozen.deliveryFeeTiyin,
      paymentSettings: order.funnel.paymentSettings,
      method: parsed.method,
    });

    // 2. Atmos to'lov usullari (atmos_full | atmos_prepay)
    if (parsed.method === "atmos_full" || parsed.method === "atmos_prepay") {
      const addr = parsed.address;
      if (parsed.method === "atmos_prepay" && !addr) {
        throw new AppError("VALIDATION", t("checkout.addressRequired"));
      }

      if (order.stage === "abandoned") {
        assertTransition("stage", "abandoned", "checkout_opened");
        assertTransition("stage", "checkout_opened", "payment_started");
      } else if (order.stage !== "payment_started") {
        assertTransition("stage", order.stage, "payment_started");
      }

      const kind = parsed.method === "atmos_full" ? "full" : "prepay";
      const comment = addr?.comment?.trim() ? addr.comment.trim() : null;
      const siteBase = (
        process.env.NEXT_PUBLIC_SITE_URL || new URL(request.url).origin
      ).replace(/\/+$/, "");
      const returnUrl = `${siteBase}/shop/${encodeURIComponent(order.funnel.slug)}/result?t=${encodeURIComponent(order.publicToken)}`;

      if (order.isFixture && isE2EFixturesEnabled()) {
        if (!isE2EFixtureAtmosConnected(order.funnel.slug)) {
          throw new AppError("PAYMENT_METHOD_DISABLED", t("checkout.comingSoon"));
        }
        const payment = startE2EFixtureAtmosPayment(order.publicToken, {
          kind,
          amountTiyin: pricing.dueNow,
          discountTiyin: pricing.discount,
          deliveryFeeTiyin: pricing.delivery,
          totalTiyin: pricing.total,
          prepayTiyin: pricing.prepay,
          region: addr?.region ?? null,
          district: addr?.district ?? null,
          address: addr?.address ?? null,
          comment,
          returnUrl,
        });
        scheduleAfter(() => runOrderOutboxFastPath(order.id));
        return jsonOk({ redirectUrl: payment.redirectUrl });
      }

      const ctx = await loadAtmosProviderContext(order.workspaceId);
      if (!ctx) {
        throw new AppError("PAYMENT_METHOD_DISABLED", t("checkout.comingSoon"));
      }

      const ofdItems = buildAtmosOfdItems({
        method: parsed.method,
        productName: order.product.name,
        productMxikCode: order.product.mxikCode ?? null,
        deliveryMxikCode: ctx.deliveryMxik ?? null,
        pricing,
        testMode: ctx.testMode,
      });

      const db = adminDb();
      const { data: startRows, error: startErr } = await db.rpc(
        "start_payment",
        {
          p_workspace_id: order.workspaceId,
          p_order_id: order.id,
          p_kind: kind,
          p_amount_tiyin: pricing.dueNow.toString(),
          p_discount_tiyin: pricing.discount.toString(),
          p_delivery_fee_tiyin: pricing.delivery.toString(),
          p_total_tiyin: pricing.total.toString(),
          p_prepay_tiyin: pricing.prepay.toString(),
          p_region: addr?.region ?? null,
          p_district: addr?.district ?? null,
          p_address: addr?.address ?? null,
          p_comment: comment,
        },
      );

      if (startErr) {
        if (startErr.message.includes("ORDER_NOT_FOUND")) {
          throw new AppError("NOT_FOUND", t("errors.notFound"));
        }
        if (startErr.message.includes("PAYMENT_IN_PROGRESS")) {
          throw new AppError("CONFLICT", t("checkout.paymentInProgress"));
        }
        if (startErr.message.includes("PRICE_MISMATCH")) {
          throw new AppError("PRICE_CHANGED", t("checkout.priceChanged"));
        }
        if (startErr.message.includes("INVALID_TRANSITION")) {
          throw new InvalidTransitionError("stage", order.stage, "payment_started");
        }
        throw new AppError("INTERNAL", t("errors.generic"), startErr.message);
      }

      const started = (Array.isArray(startRows) ? startRows[0] : startRows) as {
        payment_id?: string;
        account_no?: number | string;
        existing_pending?: boolean;
        redirect_url?: string | null;
      } | null;

      if (!started?.payment_id || started.account_no == null) {
        throw new AppError("INTERNAL", t("errors.generic"));
      }

      if (started.existing_pending && started.redirect_url) {
        return jsonOk({ redirectUrl: started.redirect_url });
      }

      const provider = createAtmosProvider();
      let created;
      try {
        created = await provider.createPayment(ctx, {
          paymentId: started.payment_id,
          accountNo: started.account_no,
          amountTiyin: pricing.dueNow,
          locale: order.funnel.locale ?? "uz",
          returnUrl,
          ofdItems,
        });
      } catch (err) {
        const reason =
          err instanceof Error ? err.message : "Atmos createPayment xatosi";
        await db.rpc("mark_payment_failed", {
          p_workspace_id: order.workspaceId,
          p_payment_id: started.payment_id,
          p_reason: reason,
          p_next_state: "failed",
        });
        throw new AppError(
          "PROVIDER_ERROR",
          t("errors.providerError"),
          reason,
        );
      }

      const { error: attachErr } = await db.rpc("attach_payment_txn", {
        p_workspace_id: order.workspaceId,
        p_payment_id: started.payment_id,
        p_provider_txn_id: created.providerTxnId,
        p_payload: created.rawPayload ?? {},
        p_redirect_url: created.redirectUrl,
      });

      if (attachErr) {
        throw new AppError("INTERNAL", t("errors.generic"), attachErr.message);
      }

      scheduleAfter(() => runOrderOutboxFastPath(order.id));
      return jsonOk({ redirectUrl: created.redirectUrl });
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

    const streetAddress = addr.address?.trim() ? addr.address.trim() : null;

    if (order.isFixture && isE2EFixturesEnabled()) {
      placeE2EFixtureCodOrder(order.publicToken, {
        region: addr.region,
        district: addr.district,
        address: streetAddress,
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
      p_address: streetAddress,
      p_comment: comment,
      p_discount_tiyin: pricing.discount.toString(),
      p_delivery_fee_tiyin: pricing.delivery.toString(),
      p_total_tiyin: pricing.total.toString(),
    });

    if (error) {
      if (error.message.includes("ORDER_NOT_FOUND")) {
        throw new AppError("NOT_FOUND", t("errors.notFound"));
      }
      if (error.message.includes("PRICE_MISMATCH")) {
        throw new AppError("PRICE_CHANGED", t("checkout.priceChanged"));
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
