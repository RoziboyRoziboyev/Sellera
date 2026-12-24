import { handleResetComplete } from "@/lib/reset/handlers";

export async function POST(request: Request): Promise<Response> {
  return handleResetComplete(request);
}
