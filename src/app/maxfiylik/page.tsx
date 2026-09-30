import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'

export default function MaxfiylikPage() {
    return (
        <div className="min-h-screen bg-neutral-50 py-12 px-4 sm:px-6 font-sans text-neutral-800">
            <div className="max-w-2xl mx-auto bg-white p-8 sm:p-10 rounded-3xl shadow-sm border border-neutral-200">
                <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 hover:text-emerald-700 mb-6">
                    <ArrowLeft className="w-4 h-4" /> Bosh sahifaga qaytish
                </Link>

                <h1 className="text-2xl font-extrabold text-neutral-900 pb-3 border-b border-neutral-200 mb-6">
                    Maxfiylik Siyosati (Privacy Policy)
                </h1>

                <div className="space-y-4 text-xs sm:text-sm leading-relaxed text-neutral-600">
                    <section>
                        <h2 className="font-bold text-neutral-900 text-base mb-1">1. Shaxsga doir ma'lumotlar</h2>
                        <p>Ushbu siyosat O'zbekiston Respublikasining "Shaxsga doir ma'lumotlar to'g'risida"gi Qonuniga muvofiq ishlab chiqilgan. Kiritilgan ism, telefon raqami va manzil faqat buyurtmani yetkazib berish va tasdiqlash uchun xizmat qiladi.</p>
                    </section>

                    <section>
                        <h2 className="font-bold text-neutral-900 text-base mb-1">2. Xavfsizlik va Shifrlash</h2>
                        <p>Barcha ma'lumotlar xavfsiz 256-bit SSL shifrlash protokollari orqali uzatiladi. Karta ma'lumotlari serverlarimizda saqlanmaydi va to'g'ridan-to'g'ri Click, Payme yoki bank litsenziyasiga ega shlyuzlar orqali qayta ishlanadi.</p>
                    </section>

                    <section>
                        <h2 className="font-bold text-neutral-900 text-base mb-1">3. Uchinchi shaxslarga berilmaslik</h2>
                        <p>Xaridorlarning ma'lumotlari qat'iy himoyalangan bo'lib, uchinchi shaxslarga sotilmaydi yoki noqonuniy oshkor etilmaydi.</p>
                    </section>
                </div>
            </div>
        </div>
    )
}
