import Link from "next/link";
import { t } from "@/lib/i18n";

interface ShopFooterProps {
  shopName: string;
  privacyUrl: string;
  termsUrl: string;
}

export function ShopFooter({ shopName, privacyUrl, termsUrl }: ShopFooterProps) {
  return (
    <footer className="border-t border-slate-200 px-4 pt-6 pb-24 text-center text-xs text-slate-500">
      <p className="font-semibold text-slate-700">{shopName}</p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
        <Link
          href={privacyUrl}
          className="underline underline-offset-2 hover:text-slate-700"
        >
          {t("common.privacy")}
        </Link>
        <span aria-hidden="true">·</span>
        <Link
          href={termsUrl}
          className="underline underline-offset-2 hover:text-slate-700"
        >
          {t("common.purchaseTerms")}
        </Link>
        <span aria-hidden="true">·</span>
        <span>{t("common.builtWith")}</span>
      </div>
    </footer>
  );
}
