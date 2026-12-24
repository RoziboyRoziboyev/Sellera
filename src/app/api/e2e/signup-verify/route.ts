import { isSignupFixtureMode, verifyE2ESignup } from "@/lib/signup/store";
import { hashSignupToken } from "@/lib/signup/tokens";

/** Faqat E2E: botda raqam yuborilganini taqlid qiladi. */
export async function POST(request: Request): Promise<Response> {
  if (!isSignupFixtureMode()) {
    return Response.json({ ok: false }, { status: 404 });
  }
  const token = new URL(request.url).searchParams.get("token") ?? "";
  return Response.json({ ok: verifyE2ESignup(hashSignupToken(token)) });
}
