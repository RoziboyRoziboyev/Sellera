# Sellera.uz

Meta reklamasidan kelgan xaridorni 2 bosqichli voronka orqali onlayn to'lov yoki predoplataga undaydigan, to'lamaganlarni 3 daqiqada sotuv bo'limiga uzatadigan platforma.

- Spetsifikatsiya: [`docs/MVP.md`](docs/MVP.md)
- AI agentlar uchun qoidalar: [`AGENTS.md`](AGENTS.md)
- Eski kod (faqat namuna uchun): `legacy/`

## Ishga tushirish

```bash
npm install
cp .env.example .env.local   # Supabase kalitlarini kiriting
npm run dev                  # http://localhost:3000
```

Bazani tayyorlash: Supabase loyihasida (Frankfurt) `supabase/migrations/` dagi fayllarni tartib bilan ishga tushiring (SQL Editor yoki `supabase db push`).

Pilot voronka yaratish:

```bash
npm run seed:pilot -- --shop "TechMarket" --shop-slug techmarket \
  --product "Ultra Watch 9" --slug watch --price 199000 --old-price 350000 \
  --offer2 349000 --offer3 398000
```

## Buyruqlar

| Buyruq | Nima qiladi |
| --- | --- |
| `npm run dev` | Lokal server |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript tekshiruvi |
| `npm test` | Unit testlar (Vitest) |
| `npm run test:e2e` | Playwright (avval `npm run build`) |
| `npm run seed:pilot` | Pilot workspace va voronka |
