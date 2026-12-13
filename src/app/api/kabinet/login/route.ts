import { handleSellerLogin } from "@/lib/seller/handlers";

export async function POST(request: Request): Promise<Response> {
  return handleSellerLogin(request);
}
