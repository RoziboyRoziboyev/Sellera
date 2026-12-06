import type { Metadata } from "next";
import Link from "next/link";
import {
  formatLegalField,
  isLegalDraftBannerEnabled,
  LEGAL_COMPANY,
  warnIfLegalIncomplete,
} from "@/config/legal";

export const metadata: Metadata = {
  title: "Ommaviy oferta — Sellera",
  description: "Sellera.uz platformasidan foydalanish bo'yicha sotuvchilar uchun obuna shartlari.",
};

export default function OfertaPage() {
  warnIfLegalIncomplete();
  const isDraft = isLegalDraftBannerEnabled();

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 text-slate-800">
      {isDraft && (
        <div
          role="status"
          className="mb-6 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
        >
          Loyiha — yurist tekshiruvidan o&apos;tmagan
        </div>
      )}

      <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
        Ommaviy oferta (sotuvchilar uchun)
      </h1>
      <p className="mt-2 text-sm text-slate-500">
        Sellera.uz dasturiy xizmatidan foydalanish va obuna shartlari
      </p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed sm:text-base">
        <section>
          <h2 className="text-lg font-semibold text-slate-900">1. Xizmat tavsifi</h2>
          <p className="mt-2">
            Sellera.uz sotuvchilarga Meta (Facebook/Instagram) reklamasidan kelgan xaridorlar uchun
            2 bosqichli sotuv voronkasini (landing va to&apos;lov tanlash sahifasi) yaratish, onlayn
            to&apos;lov va naqd to&apos;lov (COD) buyurtmalarini qabul qilish hamda buyurtma
            ma&apos;lumotlarini sotuvchining Telegram guruhiga va tahlil tizimlariga uzatish
            imkonini beruvchi SaaS platformadir.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">2. Tariflar</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>
              <strong>Start:</strong> 250 000 so&apos;m / oy
            </li>
            <li>
              <strong>Pro:</strong> 450 000 so&apos;m / oy
            </li>
            <li>
              <strong>Agency:</strong> 800 000 so&apos;m / oy
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">3. To&apos;lov tartibi</h2>
          <p className="mt-2">
            Obuna to&apos;lovi tanlangan tarif bo&apos;yicha har oy oldindan to&apos;lanadi. To&apos;lov
            o&apos;z vaqtida amalga oshirilmasa, voronkalarga kirish vaqtincha cheklanishi mumkin.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">4. Javobgarlik chegaralari</h2>
          <p className="mt-2">
            Sellera.uz faqat texnik platforma taqdim etadi. Sotilayotgan mahsulotning sifati, qonuniyligi,
            kafolati, narxi va xaridorga o&apos;z vaqtida yetkazib berilishi to&apos;liq sotuvchining
            zimmasidadir. To&apos;lov provayderlari va tashqi servislar faoliyatidagi uzilishlar uchun
            platforma texnik imkoniyat doirasida yordam ko&apos;rsatadi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">
            5. Shaxsiy ma&apos;lumotlar bo&apos;yicha sotuvchi majburiyatlari
          </h2>
          <p className="mt-2">
            Sotuvchi buyurtma orqali olingan xaridorlarning shaxsiy ma&apos;lumotlaridan (ism, telefon,
            manzil) faqat buyurtmani bajarish maqsadida foydalanishga, uchinchi shaxslarga ruxsatsiz
            tarqatmaslikka va O&apos;zbekiston Respublikasi qonunchiligi talablariga rioya qilishga
            majburdir.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">6. Obunani bekor qilish</h2>
          <p className="mt-2">
            Sotuvchi keyingi hisob-kitob davri boshlanishidan kamida 3 kun oldin xabardor qilib,
            obunani bekor qilishi mumkin. Joriy to&apos;langan oy uchun mablag&apos; qaytarilmaydi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">7. Xizmat ko&apos;rsatuvchi rekvizitlari</h2>
          <dl className="mt-2 space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
            <div>
              <dt className="inline font-medium text-slate-700">Tashkilot nomi: </dt>
              <dd className="inline">{formatLegalField(LEGAL_COMPANY.companyName)}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-slate-700">STIR (INN): </dt>
              <dd className="inline">{formatLegalField(LEGAL_COMPANY.inn)}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-slate-700">Manzil: </dt>
              <dd className="inline">{formatLegalField(LEGAL_COMPANY.address)}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-slate-700">Telefon: </dt>
              <dd className="inline">{formatLegalField(LEGAL_COMPANY.phone)}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-slate-700">Email: </dt>
              <dd className="inline">{formatLegalField(LEGAL_COMPANY.email)}</dd>
            </div>
          </dl>
        </section>
      </div>

      <div className="mt-10 border-t border-slate-200 pt-6 text-sm text-slate-500">
        <Link href="/maxfiylik" className="underline underline-offset-2 hover:text-slate-800">
          Maxfiylik siyosati
        </Link>
      </div>
    </main>
  );
}
