import { handleAdminLogin } from "@/lib/admin/handlers";

export async function POST(request: Request) {
  return handleAdminLogin(request);
}
