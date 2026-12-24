import { handleResetStart } from "@/lib/reset/handlers";

export async function POST(request: Request): Promise<Response> {
  return handleResetStart(request);
}
