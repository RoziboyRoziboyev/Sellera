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
            Sellera.uz sotuvchiga reklamadan kelgan xaridorlar uchun mahsulot sahifasi ochish, saytdagi va Facebook formasidagi arizalarni qabul qilish, buyurtmalarni kabinetda yuritish, ularni sotuvchining Telegram guruhi va CRM tizimiga yuborish hamda reklama natijasini ko&apos;rish imkonini beradi. Sellera mahsulot sotmaydi va yetkazmaydi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">2. Ro&apos;yxatdan o&apos;tish va akkaunt</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Ro&apos;yxatdan o&apos;tishda ism, do&apos;kon nomi, email va Telegram orqali tasdiqlangan telefon raqami beriladi. Bitta raqamga bitta do&apos;kon ochiladi.</li>
            <li>Parolni saqlash va operatorlarga berilgan kirishlar uchun sotuvchi javob beradi. Operator ishdan ketsa, uning kirishini sotuvchi o&apos;chiradi.</li>
            <li>Akkauntdan qilingan amallar sotuvchi nomidan qilingan hisoblanadi.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">3. Bepul sinov davri</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Yangi do&apos;konga 14 kun bepul sinov beriladi. Karta so&apos;ralmaydi, sinov o&apos;z-o&apos;zidan pullik tarifga aylanmaydi.</li>
            <li>Sinovda Pro tarif imkoniyatlari ochiq, AI qo&apos;ng&apos;iroq yordamchisi bundan mustasno.</li>
            <li>Sinov tugab, tarif tanlanmasa, sahifa yangi buyurtma qabul qilmaydi. Kabinet va oldingi buyurtmalar ochiq qoladi.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">4. Tariflar</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li><strong>Start:</strong> oyiga 250 000 so&apos;m. 1 ta faol sahifa, 1 ta operator.</li>
            <li><strong>Pro:</strong> oyiga 450 000 so&apos;m. 5 ta faol sahifa, 3 ta operator, AI qo&apos;ng&apos;iroq yordamchisini ulash imkoni.</li>
            <li><strong>Agency:</strong> oyiga 800 000 so&apos;m. 20 ta faol sahifa, 10 ta operator, AI qo&apos;ng&apos;iroq yordamchisini ulash imkoni.</li>
          </ul>
          <p className="mt-2">
            AI qo&apos;ng&apos;iroqlari uchun to&apos;lov tarifga kirmaydi va alohida olinadi. Narx o&apos;zgarsa, sotuvchi kamida 10 kun oldin xabardor qilinadi, to&apos;langan davr narxi o&apos;zgarmaydi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">5. To&apos;lov va muddat</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Tarif oldindan, oy uchun to&apos;lanadi. Muddat tugashidan oldin eslatma yuboriladi.</li>
            <li>To&apos;lov qilinmasa, sahifa yangi buyurtma qabul qilmaydi. Ochiq buyurtmalar bilan ishlash davom etadi, ma&apos;lumot o&apos;chirilmaydi.</li>
            <li>Sotuvchi istalgan vaqtda keyingi oyni to&apos;lamay, xizmatdan voz kechishi mumkin. Boshlangan oy uchun pul qaytarilmaydi, Sellera aybi bilan xizmat ishlamagan kunlar bundan mustasno.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">6. Sotuvchining majburiyatlari</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Mahsulot sifati, qonuniyligi, kafolati, narxi, yetkazilishi va qaytarilishi uchun sotuvchi javob beradi.</li>
            <li>Sahifada o&apos;zining haqiqiy nomi, telefoni, manzili, emaili va qaytarish tartibini ko&apos;rsatadi.</li>
            <li>Soxta sharh, yolg&apos;on chegirma va savdosi taqiqlangan mahsulot joylashtirmaydi.</li>
            <li>Xaridor ma&apos;lumotidan faqat buyurtmani bajarish uchun foydalanadi va ruxsatsiz boshqaga bermaydi.</li>
            <li>Facebook formasidan yoki boshqa tizimdan lid ulasa, xaridordan bunga rozilik olingan bo&apos;lishini ta&apos;minlaydi.</li>
            <li>AI qo&apos;ng&apos;iroq yordamchisini yoqsa, forma va sahifasida avtomatik qo&apos;ng&apos;iroq bo&apos;lishi haqida xaridorni ogohlantiradi.</li>
          </ul>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">7. Sellera javobgarligi</h2>
          <p className="mt-2">
            Sellera xizmatning uzluksiz ishlashi va ma&apos;lumot saqlanishi uchun choralar ko&apos;radi. Telegram, Meta, pochta, to&apos;lov va aloqa xizmatlaridagi uzilishlar uchun javob bermaydi. Sellera&apos;ning javobgarligi sotuvchi oxirgi 3 oyda to&apos;lagan summadan oshmaydi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">8. To&apos;xtatish</h2>
          <p className="mt-2">
            Sotuvchi shartlarni jiddiy buzsa (taqiqlangan mahsulot, aldash, begona ma&apos;lumotdan foydalanish), Sellera do&apos;konni to&apos;xtatib, sababini aytadi. Sotuvchi so&apos;rasa, buyurtmalari ro&apos;yxati beriladi.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-slate-900">9. Xizmat ko&apos;rsatuvchi rekvizitlari</h2>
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
