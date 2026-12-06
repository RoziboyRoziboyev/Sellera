import {
  applyE2EFixtureAtmosCallback,
  isE2EFixturesEnabled,
  setE2EFixtureAtmosConnected,
} from "@/lib/funnel/fixtures";
import { processE2EFixtureTelegramFastPath } from "@/lib/funnel/fixtures";

export async function POST(request: Request): Promise<Response> {
  if (!isE2EFixturesEnabled()) {
    return Response.json({ ok: false }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as {
    action?: string;
    enabled?: boolean;
    invoice?: number;
    transaction_id?: string;
    amount?: number | string;
  } | null;

  if (body?.action === "set_connected") {
    setE2EFixtureAtmosConnected(Boolean(body.enabled));
    return Response.json({ ok: true, enabled: Boolean(body.enabled) });
  }

  if (body?.action === "mock_callback") {
    const res = applyE2EFixtureAtmosCallback({
      invoice: Number(body.invoice),
      transactionId: String(body.transaction_id ?? ""),
      amountTiyin: BigInt(body.amount ?? 0),
    });
    if (res.ok && res.orderToken) {
      processE2EFixtureTelegramFastPath(res.orderToken);
    }
    return Response.json({
      status: res.ok ? 1 : 0,
      message: res.message,
    });
  }

  return Response.json({ ok: false }, { status: 400 });
}
