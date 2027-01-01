# Sellera auditi · 935ed7e

## Tekshiruv chegarasi

Faol kod, test va hujjatlarning 513 fayli GitHub nusxasi bilan mos. legacy/ ishlatilmaydi. Node 24 da npm ci, TypeScript, ESLint va Vitest tekshirildi. 88 test faylidagi 628 test o'tdi. Bu natija real to'lov, reklama, qo'ng'iroq yoki jo'natma sinovini qamramaydi. Brauzer va build natijalari har PR uchun CI da yuritiladi.

## Topilmalar va qayta tekshirish mezonlari

| Yo'nalish | Dalil | Tekshiruv |
|---|---|---|
| M49 CRM | src/lib/outbox/handlers/crm.ts buyurtma, mahsulot va paketni workspace_id bilan oladi. Handler qaytgan obyektni qayta solishtirmaydi. | Sun'iy store begona do'kon yoki boshqa buyurtma qaytarsa HTTP chaqiruvi bo'lmasin. |
| M50 Xaridor | LeadForm.tsx saqlangan liddan keyin fbq ni navigatsiyadan oldin chaqiradi. Pixel xatosi umumiy catch ga tushadi. | fbq xato bersa ham checkout ochilsin. |
| M51 Pul | crm.ts cod_uzs uchun stage ni cancelled bilan solishtiradi. transitions.ts da cancelled va returned faqat fulfillment holatlari. | Bekor yoki qaytgan buyurtma uchun qoldiq nol, faol qisman to'lovda faqat farq yuborilsin. |
| M52 Reklama | ad-report.ts yetkazilgan summani hisoblaydi. Reklama sarfi kiritilmaydi. | Xarajat bo'lmasa noma'lum, maxraj nol bo'lsa nisbat yo'q. |
| M53–54 Kabinet | mini-crm.spec.ts izoh, qayta aloqa va bo'limlarni qamraydi. | Mobil va klaviatura sinovlarida mavjud amallar saqlansin. |
| M55 Telegram | 0027 va telegram.ts guruh ulanmaganida done holatini yo'qolgan lid hisobidan chiqaradi. | Eski qaror asosida bu xatti-harakatni o'zgartirmang. |
| M56 Muddat | SellerShell.tsx kunlarni yuqoriga yaxlitlaydi. Oxirgi bir necha daqiqada ham 1 kun ko'rinadi. | Aniq tugash vaqti va reklama bo'yicha ogohlantirish ko'rinsin. |
| M57 Tiklash | CI migrations PostgreSQL 15 da ishlaydi. Ishchi muhit PostgreSQL 17. | Har ikki versiyada yangi bazaga migratsiya va smoke sinovlari. |

## Chiqarishdan oldin

- Sinov ma'lumotlari bilan brauzer, SQL va integratsiya xatolarini tekshirish.
- Pulni qaytarish, tuzatish va qayta jo'natish amallarini haqiqiy provayder va operator hisoboti bilan alohida tekshirish.
- Ishlayotgan saytdagi versiya va schema_version ni solishtirish. Baza zaxirasi Storage va Auth tiklanganini isbotlamaydi.
