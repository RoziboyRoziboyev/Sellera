import { handleSignupComplete } from "@/lib/signup/handlers";

export async function POST(request: Request): Promise<Response> {
  return handleSignupComplete(request);
}
