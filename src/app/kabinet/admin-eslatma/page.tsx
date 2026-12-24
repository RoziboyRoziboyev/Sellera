import { cn } from "cn";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { tSeller } from "@/lib/seller/i18n";

export default function KabinetAdminNoticePage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-xl">
            {tSeller("seller.adminOnly.title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-slate-600">
            {tSeller("seller.adminOnly.description")}
          </p>
          <Link href="/admin" className={cn(buttonVariants({ className: "w-full" }))}>
            {tSeller("seller.adminOnly.goToAdmin")}
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
