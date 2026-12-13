import { handleAdminLogout } from "@/lib/admin/handlers";

export async function POST(request: Request) {
  return handleAdminLogout(request);
}
