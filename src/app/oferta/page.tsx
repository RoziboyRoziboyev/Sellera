import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'

export default function OfertaPage() {
    return (
        <div className="min-h-screen bg-neutral-50 py-12 px-4 sm:px-6 font-sans text-neutral-800">
            <div className="max-w-2xl mx-auto bg-white p-8 sm:p-10 rounded-3xl shadow-sm border border-neutral-200">
                <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-600 hover:text-emerald-700 mb-6">
                    <ArrowLeft className="w-4 h-4" /> Bosh sahifaga qaytish
                </Link>

                <h1 className="text-2xl font-extrabold text-neutral-900 pb-3 border-b border-neutral-200 mb-6">
                    Ommaviy Oferta (Foydalanish Shartlari)
                </h1>

                <div className="space-y-4 text-xs sm:text-sm leading-relaxed text-neutral-600">
                    <section>
                        <h2 className="font-bold text-neutral-900 text-base mb-1">1. Umumiy qoidalar</h2>
                        <p>Ushbu Ommaviy Oferta O'zbekiston Respublikasining Fuqarolik Kodeksi hamda "Elektron tijorat to'g'risida"gi Qonuniga muvofiq rasmiy taklif hisoblanadi. Saytda buyurtma berish ushbu shartlarga to'liq rozilik bildirish (aksept) hisoblanadi.</p>
                    </section>

                    <section>
                        <h2 className="font-bold text-neutral-900 text-base mb-1">2. Buyurtma va To'lov</h2>
                        <ul className="list-disc pl-5 space-y-1">
                            <li>Xaridor to'lovni Click, Payme, Uzum Nasiya yoki yetkazib berganda naqd/karta orqali amalga oshirishi mumkin.</li>
                            <li>Barcha to'lovlar O'zbekiston milliy valyutasi (so'm)da qabul qilinadi.</li>
                            <li>Har bir elektron to'lov uchun qonuniy fiskal kassa cheki (onlayn KKM) taqdim etiladi.</li>
                        </ul>
                    </section>

                    <section>
                        <h2 className="font-bold text-neutral-900 text-base mb-1">3. Mahsulotni qaytarish (10 kunlik kafolat)</h2>
                        <p>O'zbekiston Respublikasining "Iste'molchilar huquqlarini himoya qilish to'g'risida"gi Qonuniga asosan, xaridor nuqsonsiz mahsulotni 10 kun ichida uning tovar ko'rinishi, qadog'i va xarid cheki saqlangan holda qaytarish huquqiga ega.</p>
                    </section>

                    <section className="pt-4 border-t border-neutral-100 text-xs text-neutral-500 space-y-1">
                        <div><b>Sotuvchi:</b> "Sellera E-commerce" MCHJ / YATT</div>
                        <div><b>STIR:</b> 309 884 125</div>
                        <div><b>Manzil:</b> Toshkent shahri, O'zbekiston</div>
                        <div><b>Aloqa:</b> +998 90 123 45 67 | support@sellera.uz</div>
                    </section>
                </div>
            </div>
        </div>
    )
}
