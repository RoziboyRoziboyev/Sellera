import { handleSellerUpload } from "@/lib/seller/upload";

export async function POST(request: Request): Promise<Response> {
  return handleSellerUpload(request);
}
