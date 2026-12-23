import type { Metadata } from "next";
import { cacheLife, cacheTag } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  FUNNEL_REVALIDATE_SECONDS,
  funnelCacheTag,
  getActiveFunnelBySlug,
} from "@/lib/funnel/queries";
import { isSellerInfoComplete } from "@/lib/funnel/schema";
import { t } from "@/lib/i18n";
import { format as formatMoney, parseDbTiyin } from "@/lib/money";
import { display as displayPhone } from "@/lib/phone";

export const instant = false;

interface ShopTermsPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({
  params,
}: ShopTermsPageProps): Promise<Metadata> {
  const { slug } = await params;
  const funnel = await getActiveFunnelBySlug(slug);
  if (!funnel) notFound();
  return {
    title: `${t("terms.title")} | ${funnel.content.shopName}`,
    robots: { index: false, follow: true },
  };
}

const linkClass = "underline underline-offset-2 hover:text-slate-950";

export default async function ShopTermsPage({ params }: ShopTermsPageProps) {
  "use cache";
  const { slug } = await params;
  cacheLife({ revalidate: FUNNEL_REVALIDATE_SECONDS });
  cacheTag("funnels", funnelCacheTag(slug));

  const funnel = await getActiveFunnelBySlug(slug);
  if (!funnel) notFound();

  const { seller } = funnel.content;
  const deliveryFee = parseDbTiyin(funnel.deliveryFeeTiyin);
  const offers =
    funnel.offers.length > 0
      ? funnel.offers.map((o) => ({
          id: o.id,
          title: `${funnel.product.name} · ${o.title}`,
          priceTiyin: o.priceTiyin,
        }))
      : [
          {
            id: funnel.id,
            title: funnel.product.name,
            priceTiyin: funnel.priceTiyin,
          },
        ];

  return (
    <div className="min-h-screen bg-slate-100">
      <main className="mx-auto min-h-screen max-w-[430px] space-y-6 bg-white px-4 py-6 text-sm leading-relaxed text-slate-700 shadow-sm">
        <div className="space-y-2">
          <Link href={`/shop/${funnel.slug}`} className={linkClass}>
            ← {t("terms.back")}
          </Link>
          <h1 className="text-xl font-extrabold tracking-tight text-slate-950">
            {t("terms.title")}
          </h1>
          <p>{funnel.content.shopName}</p>
        </div>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900">
            {t("terms.sellerTitle")}
          </h2>
          <dl className="space-y-1 break-words">
            {seller.legalName && (
              <div>
                <dt className="inline text-slate-500">{t("terms.legalName")}: </dt>
                <dd className="inline font-medium text-slate-900">
                  {seller.legalName}
                </dd>
              </div>
            )}
            {seller.phone && (
              <div>
                <dt className="inline text-slate-500">{t("terms.phone")}: </dt>
                <dd className="inline">
                  <a href={`tel:+${seller.phone}`} className={linkClass}>
                    {displayPhone(seller.phone)}
                  </a>
                </dd>
              </div>
            )}
            {seller.address && (
              <div>
                <dt className="inline text-slate-500">{t("terms.address")}: </dt>
                <dd className="inline">{seller.address}</dd>
              </div>
            )}
            {seller.email && (
              <div>
                <dt className="inline text-slate-500">{t("terms.email")}: </dt>
                <dd className="inline">
                  <a href={`mailto:${seller.email}`} className={linkClass}>
                    {seller.email}
                  </a>
                </dd>
              </div>
            )}
          </dl>
          {!isSellerInfoComplete(seller) && <p>{t("terms.sellerMissing")}</p>}
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900">
            {t("terms.priceTitle")}
          </h2>
          <ul className="space-y-1">
            {offers.map((o) => (
              <li key={o.id} className="flex justify-between gap-4">
                <span>{o.title}</span>
                <span className="shrink-0 font-medium tabular-nums text-slate-900">
                  {formatMoney(parseDbTiyin(o.priceTiyin))}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900">
            {t("terms.deliveryTitle")}
          </h2>
          {funnel.content.deliveryInfo && <p>{funnel.content.deliveryInfo}</p>}
          {deliveryFee > 0n ? (
            <p>{t("terms.deliveryFee", { fee: formatMoney(deliveryFee) })}</p>
          ) : (
            !funnel.content.deliveryInfo && <p>{t("terms.deliveryFree")}</p>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900">
            {t("terms.orderTitle")}
          </h2>
          <p>{t("terms.orderText")}</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900">
            {t("terms.returnTitle")}
          </h2>
          <p className="break-words whitespace-pre-line">
            {seller.returnPolicy || t("terms.returnMissing")}
          </p>
        </section>

        <p className="border-t border-slate-200 pt-4 text-xs text-slate-500">
          {t("terms.platformNote")}
        </p>
      </main>
    </div>
  );
}
