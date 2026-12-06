import {
  isE2EFixturesEnabled,
  shiftE2EFixtureOrderTime,
} from "@/lib/funnel/fixtures";

export async function POST(request: Request): Promise<Response> {
  if (!isE2EFixturesEnabled()) {
    return Response.json({ ok: false }, { status: 404 });
  }

  const body = (await request.json().catch(() => null)) as {
    orderToken?: string;
    shiftSeconds?: number;
  } | null;

  if (
    !body?.orderToken ||
    typeof body.shiftSeconds !== "number" ||
    !Number.isFinite(body.shiftSeconds)
  ) {
    return Response.json({ ok: false }, { status: 400 });
  }

  const ok = shiftE2EFixtureOrderTime(body.orderToken, body.shiftSeconds);
  return Response.json({ ok }, { status: ok ? 200 : 404 });
}
