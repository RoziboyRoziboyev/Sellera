# Voronka materiallari papkasi (`pilots/<funnel-slug>/`)

Har bir pilot sotuvchi voronkasi uchun alohida papka ochiladi: `pilots/<funnel-slug>/`.
(`pilots/_example/` va `pilots/namuna/` dan tashqari barcha `pilots/*` papkalari `.gitignore` da — Git'ga kirmaydi.)

## Papka tuzilmasi

```
pilots/
  <funnel-slug>/
    funnel.json       # Matnlar va rasm yo'llari
    images/
      1.jpg           # Mahsulot rasmlari (jpg, jpeg, png, webp; har biri ≤ 3 MB)
      2.jpg
```

## `funnel.json` qoidalari

- `funnelSlug`: `onboard:seller` (yoki `seed:pilot`) bilan yaratilgan voronka `slug`i.
- `content.images[]`: `images/1.jpg` ko'rinishidagi lokal yo'l yoki tashqi `https://...` URL.
- `content.reviews[].image`: `null`, `images/...` lokal yo'l yoki `https://...` URL.
- `content.reviews[].verified`: `boolean` (ixtiyoriy, default `false`). **Muhim:** `verified: true` faqat sotuvchida haqiqiy buyurtma isboti bo'lsa qo'yiladi.
- `content.reviews[].rating`: `1` dan `5` gacha butun son yoki `null` (ixtiyoriy, default `null` — bo'lmasa yulduzlar ko'rsatilmaydi).
- `content.videoUrl`: `null` yoki `https://...` URL.
- `content.countdown`:
  - `enabled`: `true` yoki `false`.
  - `endsAt`: ISO-8601 sana (`"2027-06-30T23:59:00+05:00"`).
  - **Eslatma:** `countdown.endsAt` muddati o'tsa taymer sahifada avtomatik yashirinadi — aksiya davom etayotgan bo'lsa sanani yangilab, `funnel:content` ni qayta ishga tushiring.
- `content.seller`: sotuvchi rekvizitlari (`legalName`, `phone`, `address`, `email`) va `returnPolicy`. `/shop/<slug>/shartlar` sahifasida xaridorga ko'rinadi. Bo'sh qolsa tayyorlik kartasi ❌ ko'rsatadi. JSHSHIR va pasport raqami yozilmaydi.
- `content.stockBadge.enabled`: `true` bo'lsa va `products.stock_qty` to'ldirilgan bo'lsa ombor qoldig'i ko'rsatiladi.

## Ishga tushirish tartibi

1. Avval `--dry-run` bilan tekshiring (hech narsa yuklamaydi va yozmaydi):
   ```bash
   npm run funnel:content:prod -- --dir pilots/<funnel-slug> --dry-run
   ```
2. Production'ga yuklang:
   ```bash
   npm run funnel:content:prod -- --dir pilots/<funnel-slug> --prod
   ```
   *(Mahalliy dev uchun: `npm run funnel:content -- --dir pilots/<funnel-slug>`)*

> **Eslatma:** Landing sahifasi 60 soniya keshlanadi (`FUNNEL_REVALIDATE_SECONDS`). Yangilangan mazmun saytda 1 daqiqagacha kechikib ko'rinadi. Eski rasmlar Storage'dan avtomatik o'chirilmaydi.
