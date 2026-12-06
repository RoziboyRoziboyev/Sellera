import { jsonError, jsonOk } from "@/lib/errors";
import { getOrderByToken } from "@/lib/orders/by-token";

/**
 * GET /api/v1/orders/{token}/status
 * Javob: { stage, paymentStatus, paidTiyin, totalTiyin, number }
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  try {
    const { token } = await context.params;
    const order = await getOrderByToken(token);

    return jsonOk(
      {
        stage: order.stage,
        paymentStatus: order.paymentStatus,
        paidTiyin: order.paidTiyin.toString(),
        totalTiyin: order.totalTiyin.toString(),
        number: order.number,
      },
      {
        headers: {
          "cache-control": "no-store",
        },
      },
    );
  } catch (err) {
    return jsonError(err);
  }
}
