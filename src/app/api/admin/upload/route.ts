import { NextResponse } from "next/server";
import { handleAdminMediaUpload } from "@/lib/admin/upload-handler";

export async function POST(request: Request) {
  const result = await handleAdminMediaUpload(request);
  return NextResponse.json(result.body, { status: result.status });
}
