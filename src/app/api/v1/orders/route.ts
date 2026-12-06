import { jsonError, jsonOk } from "@/lib/errors";
import { createLeadOrder, RateLimitError } from "@/lib/orders/create";

/**
 * POST /api/v1/orders
 * Javob: { ok: true, data: { orderToken, orderNumber, eventId } }
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const result = await createLeadOrder(request);
    return jsonOk(result, { status: 201 });
  } catch (err) {
    if (err instanceof RateLimitError) {
      return jsonError(err, {
        headers: { "retry-after": String(err.retryAfterSec) },
      });
    }
    return jsonError(err);
  }
}
