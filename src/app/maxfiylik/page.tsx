import type { Metadata } from "next";
import Link from "next/link";
import {
  formatLegalField,
  isLegalDraftBannerEnabled,
  LEGAL_COMPANY,
  warnIfLegalIncomplete,
} from "@/config/legal";

export const metadata: Metadata = {
  title: "Maxfiylik siyosati — Sellera",
  description: "Sellera.uz platformasida xaridorlarning shaxsiy ma'lumotlarini qayta ishlash siyosati.",
};

export default function MaxfiylikPage() {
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
        Maxfiylik siyosati
      </h1>
      <p className="mt-2 text-sm text-slate-500">
        Xaridorlarning shaxsiy ma&apos;lumotlarini yig&apos;ish, saqlash va qayta ishlash tartibi
      </p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed sm:text-base">
        <section>
          <h2 className="text-lg font-semibold text-slate-900">1. Qanday ma&apos;lumotlar yig&apos;iladi</h2>
          <p className="mt-2">
            Sellera.uz platformasi orqali buyurtma rasmiylashtirganingizda quyidagi ma&apos;lumotlar
            yig&apos;iladi:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Ism va telefon raqamingiz (saytdagi yoki Facebook&apos;dagi forma orqali);</li>
            <li>Yetkazib berish manzili (viloyat, tuman va ko&apos;cha/uy manzili);</li>
            <li>Texnik ma&apos;lumotlar: IP-manzil, brauzer va qurilma turi (User-Agent);</li>
            <li>
              Reklama va tahlil identifikatorlari: <code className="rounded bg-slate-100 px-1">fbclid</code>,{" "}
              <code className="rounded bg-slate-100 px-1">_fbp</code>,{" "}
              <code className="rounded bg-slate-100 px-1">_fbc</code> hamda UTM teglari.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">2. Ma&apos;lumotlarni yig&apos;ish maqsadi</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Buyurtmangizni rasmiylashtirish va sotuvchiga yetkazish;</li>
            <li>Onlayn to&apos;lov yoki kuryer orqali to&apos;lovni amalga oshirish;</li>
            <li>Buyurtma holati bo&apos;yicha siz bilan bog&apos;lanish;</li>
            <li>Reklama kampaniyalari samaradorligini o&apos;lchash va texnik xatolarni bartaraf etish.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">3. Ma&apos;lumotlar kimga uzatiladi</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>
              <strong>Sotuvchi (buyurtma egasi):</strong> mahsulotni yetkazib berish va mijoz bilan
              bog&apos;lanish uchun;
            </li>
            <li>
              <strong>Atmos:</strong> onlayn karta to&apos;lovini (to&apos;liq yoki predoplata) amalga
              oshirish uchun;
            </li>
            <li>
              <strong>Meta (Conversions API):</strong> reklama samaradorligini o&apos;lchash uchun
              telefon va ism kabi ma&apos;lumotlar faqat SHA-256 xeshlangan ko&apos;rinishda;
            </li>
            <li>
              <strong>Telegram:</strong> sotuvchining buyurtmalar guruhiga tezkor xabarnoma yuborish
              uchun;
            </li>
            <li>
              <strong>Avtomatik ovozli yordamchi (GAPI):</strong> buyurtmani tasdiqlash va yetkazish
              manzilini aniqlash uchun avtomatik ovozli yordamchi qo&apos;ng&apos;iroq qilishi va
              suhbat yozib olinishi mumkin. Buning uchun telefon raqamingiz, ismingiz va buyurtma
              ma&apos;lumotlari qo&apos;ng&apos;iroq xizmatiga (GAPI) uzatiladi. Istalgan vaqtda
              &laquo;boshqa qo&apos;ng&apos;iroq qilmang&raquo; deyishingiz mumkin;
            </li>
            <li>
              <strong>Pochta xizmati:</strong> mahsulotni yetkazish uchun ism, telefon va manzil;
            </li>
            <li>
              <strong>Sotuvchining CRM tizimi:</strong> sotuvchi ulagan bo&apos;lsa, buyurtma
              ma&apos;lumotlari;
            </li>
            <li>
              <strong>Sentry:</strong> xatolar haqida texnik ma&apos;lumot, shaxsiy
              ma&apos;lumotlarsiz (EI serverlari);
            </li>
            <li>
              <strong>Hosting va infratuzilma:</strong> ma&apos;lumotlar bazasi Supabase (Germaniya,
              Frankfurt) va ilova serverlari Vercel infratuzilmasida saqlanadi.
            </li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">4. Transchegaraviy saqlash</h2>
          <p className="mt-2">
            Platformaning server infratuzilmasi Germaniya (Frankfurt) va boshqa xalqaro ma&apos;lumotlar
            markazlarida joylashgani sababli, ma&apos;lumotlar O&apos;zbekiston Respublikasidan tashqarida
            qayta ishlanadi va saqlanadi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">5. Saqlash muddati</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Buyurtma va to&apos;lov ma&apos;lumotlari: buyurtmani bajarish, nizolarni hal qilish va qonun talab qilgan muddat davomida;</li>
            <li>IP-manzil, brauzer ma&apos;lumoti va reklama identifikatorlari: ko&apos;pi bilan 180 kun, odatda 45 kun;</li>
            <li>buyurtmaga aylanmagan Facebook forma arizalari: 30 kun;</li>
            <li>AI yordamchi bilan suhbat matni: buyurtma bilan birga saqlanadi, siz so&apos;rasangiz o&apos;chiriladi;</li>
            <li>texnik jurnallar: 30 kundan 1 yilgacha.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">6. Xaridor huquqlari</h2>
          <p className="mt-2">
            Siz o&apos;zingiz haqingizdagi shaxsiy ma&apos;lumotlarni ko&apos;rish, aniqlashtirish yoki
            o&apos;chirishni so&apos;rash huquqiga egasiz. So&apos;rov yuborish uchun quyidagi aloqa
            ma&apos;lumotlari orqali murojaat qilishingiz mumkin.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">7. Sotuvchilar ma&apos;lumotlari</h2>
          <p className="mt-2">
            Do&apos;kon ochgan sotuvchidan ism, do&apos;kon nomi, email, telefon raqami va Telegram akkaunti identifikatori olinadi. Ular kabinetga kirish, parolni tiklash, xizmat haqida xabar berish va hisob-kitob uchun ishlatiladi. Operatorlardan faqat email olinadi. Kabinetdagi amallar kim qilgani bilan jurnalga yoziladi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">8. Aloqa va rekvizitlar</h2>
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
        <Link href="/oferta" className="underline underline-offset-2 hover:text-slate-800">
          Sotuvchilar uchun ommaviy oferta
        </Link>
      </div>
    </main>
  );
}
