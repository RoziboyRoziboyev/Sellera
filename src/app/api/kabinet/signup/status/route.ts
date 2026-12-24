import { handleSignupStatus } from "@/lib/signup/handlers";

export async function GET(request: Request): Promise<Response> {
  return handleSignupStatus(request);
}
