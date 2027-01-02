# M65 — Nosozlik va tiklash mashqi natijasi

Sana: 2027-01-02. Tartib: RUNBOOK 35-bo'lim.

## Mahalliy mashq (`tests/integration/ops.spec.ts`)

| Nosozlik | Kutilgan | Natija |
|---|---|---|
| Telegram 502 qaytaradi | Buyurtma kabinetda, tiklangach bitta xabar | ✅ |
| Telegram ulanmagan | `done` / `no_chat`, yo'qolgan lid 0, so'rov ketmaydi | ✅ |
| CRM manzili ishlamaydi | Lid saqlandi, Telegram ketdi, CRM `pending`, ulanish holati `error` | ✅ |
| Bir do'konda 200 xabar, ikki cron ustma-ust | Boshqa do'kon xabarlari dastlabki 30 tada, jami 202 ta, takror yo'q | ✅ |
| 1 200 xabar, ikki worker, qulfi yo'qolgan (`locked_until` bo'sh) xabar | Boshqa do'konning 3 xabari ham dastlabki 30 tada, takror yo'q | ✅ |
| Xabar `dead`, ops guruhi yo'q | Navbatga 0 ta, `/admin/pilot` da ko'rinadi | ✅ |
| Xabar `dead`, ops guruhi bor | Ogohlantirish bir marta keladi | ✅ |

**Tuzatilgan:** Telegram va Meta navbati `id` tartibida olinardi, 200 xabarli do'kon boshqasini oxiriga surardi (201-o'rin). #98 faqat Pochta, agent va CRM navbatiga ta'sir qilgan edi.

## Zaxira va tiklash

| Nima | Oxirgi dalil | Qamrov |
|---|---|---|
| Kunlik zaxira | [2027-01-02 07:42 Toshkent](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53237402984) | `public` sxemasi, shifrlangan, 14 kun |
| Tiklash mashqi | [2027-01-02 10:54 Toshkent](https://github.com/RoziboyRoziboyev/Sellera/actions/runs/53256674031) | Shu zaxira vaqtinchalik PostgreSQL 17 ga tiklandi: sxema 34 / 34, 27 jadval, 3 do'kon, 6 sahifa, 12 buyurtma, `anon` huquqi 0 |
| **Auth** (kirish akkauntlari) | **dalil yo'q** | Zaxirada yo'q. Yo'qolsa akkauntlar qayta ochiladi |
| **Storage** (rasmlar) | **dalil yo'q** | Zaxirada yo'q. Kabinetdan yuklangan rasmlarning nusxasi faqat Supabase'da |
| **Vault** (kalitlar) | **dalil yo'q** | Ataylab olinmaydi, qayta kiritiladi (RUNBOOK 9) |

Migratsiya testi sxema yangi bazada qurilishini ko'rsatadi, zaxira tiklanganini emas.

**Pilotdan oldin asoschiga:** mahsulot rasmlarining asl nusxasini o'z kompyuteringizda saqlang.
