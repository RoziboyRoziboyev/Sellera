import {
  getE2EFixtureTelegramCalls,
  isE2EFixturesEnabled,
} from "@/lib/funnel/fixtures";

export async function GET(request: Request): Promise<Response> {
  if (!isE2EFixturesEnabled()) {
    return Response.json({ ok: false }, { status: 404 });
  }
  const url = new URL(request.url);
  const orderToken = url.searchParams.get("orderToken") ?? undefined;
  return Response.json({
    ok: true,
    calls: getE2EFixtureTelegramCalls(orderToken),
  });
}
