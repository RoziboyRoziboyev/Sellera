import { handleSellerLogout } from "@/lib/seller/handlers";

export async function POST(request: Request): Promise<Response> {
  return handleSellerLogout(request);
}
