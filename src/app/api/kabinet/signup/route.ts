import { handleSignupStart } from "@/lib/signup/handlers";

export async function POST(request: Request): Promise<Response> {
  return handleSignupStart(request);
}
