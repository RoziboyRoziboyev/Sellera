# M61 — Meta'ga qachon, qaysi kanaldan, qaysi ID bilan yuboriladi

`event_id` har doim `<buyurtma id>:<hodisa nomi>`. Brauzer va server juftligi shu ID bilan birlashadi.

## Sayt orqali kelgan buyurtma

| Hodisa | Qachon | Brauzer | Server | Summa |
|---|---|---|---|---|
| PageView, ViewContent | Sahifa ochildi | ✅ | — | Sahifadagi narx |
| Lead | Lid saqlandi | ✅ | ✅ | Paket narxi |
| InitiateCheckout | Manzil sahifasi ochildi | ✅ | ✅ | Paket narxi |
| Purchase, to'liq onlayn | To'lov tasdiqlandi | ✅ | ✅ | Jami |
| Purchase, COD va predoplata | **Yetkazildi va pul qayd etildi** | — | ✅ | Jami |
| Prepaid (o'zimizniki) | Predoplata keldi | — | ✅ | Predoplata |

COD tasdiqlanganda, jo'natilganda, bekor qilinganda va qaytganda Purchase yuborilmaydi.

## Istisnolar (o'zgartirilmagan)

- Facebook formasidan kelgan lidga server Lead yubormaydi: uni Meta o'zi sanagan. Yetkazilgach Purchase yuboriladi.
- Operator to'g'ridan-to'g'ri tasdiqlagan lidda InitiateCheckout bo'lmasligi mumkin: xaridor manzil sahifasini ochmagan.
- 7 kundan eski hodisa, Pixel yoki token yo'q holat, USD tanlanib kursi kiritilmagan holat: yuborilmaydi, `capi_events.status = 'skipped'`. So'm summasi USD deb ketmaydi.

## Tuzatilgan xato

COD buyurtma yetkazilgach `payment_status = 'paid'` bo'ladi. Xaridor natija havolasini qayta ochsa, brauzer ham Purchase yuborardi. [Meta bir xil hodisani 48 soat ichida birlashtiradi](https://developers.facebook.com/documentation/ads-commerce/conversions-api/parameters/server-event), keyin ochilsa sotuv ikki marta sanalardi. Endi brauzer Purchase'ni faqat to'liq onlayn to'lovda va to'lovdan keyingi 24 soat ichida yuboradi. Vaqt serverdan olinadi, shuning uchun boshqa telefon yoki tozalangan brauzerda ham ishlaydi. 24 soat ichidagi takror bir xil ID bilan ketadi va Meta uni birlashtiradi.

## Dalil

| Nima | Avtomatik test | Provayderdagi dalil |
|---|---|---|
| Lead, InitiateCheckout juftligi, ID va USD summa | ✅ `meta.spec.ts` | ochiq |
| Purchase faqat yetkazilganda, bir marta | ✅ `meta.spec.ts` | ochiq |
| Eski onlayn to'lov boshqa brauzerda ochilsa Purchase yo'q | ✅ `meta.spec.ts` | ochiq |
| UTM, kampaniya, guruh, e'lon ID saqlanadi | ✅ `meta.spec.ts` | kerak emas |
| Meta ishlamasa lid saqlanadi | ✅ `meta.spec.ts` | kerak emas |
| "Deduplicated" belgisi | — | **ochiq** |
| EMQ bahosi | — | **ochiq**, ko'rinmasa "ma'lumot yo'q" deb yoziladi. Ichki maqsad 6/10 |

## Jonli tekshiruv (asoschi, 10 daqiqa)

1. Kabinet → Ulanishlar → Meta: Pixel ID, valyuta va tokenni **o'zingiz** kiriting. Tokenni chatga yozmang.
2. Events Manager → Test events'dagi kodni shu yerga qo'ying (60 daqiqa ishlaydi).
3. Telefonda buyurtma bering, kabinetda tasdiqlang, jo'nating, "Yetkazildi"ni bosing.
4. Test events'da: Lead va InitiateCheckout ikki manbadan va birlashgan; Purchase faqat oxirgi bosishdan keyin, bitta, Server'dan.
5. Skrinshotda Pixel ID, token va havoladagi `?t=` ni yashiring, yopiq qaydnomaga saqlang.
