import { RESERVED_SLUGS } from "@/lib/admin/validation";

const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z",
  и: "i", й: "y", к: "k", қ: "q", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ў: "o", ф: "f", х: "x", ҳ: "h", ц: "ts", ч: "ch", ш: "sh",
  щ: "sh", ъ: "", ы: "i", ь: "", э: "e", ю: "yu", я: "ya",
};

/** Do'kon yoki mahsulot nomidan havola uchun lotin slug (2–40 belgi). */
export function slugifyName(name: string, fallback = "dokon"): string {
  const latin = Array.from(name.toLowerCase())
    .map((ch) => CYRILLIC[ch] ?? ch)
    .join("")
    .replace(/['’‘`ʻʼ]/g, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
  const slug = latin
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  if (slug.length < 2) return fallback;
  return RESERVED_SLUGS.has(slug) ? `${slug}-dokon` : slug;
}

/** Slug band bo'lsa oxiriga qisqa son qo'shiladi. */
export function withSlugSuffix(slug: string, randomInt: () => number): string {
  return `${slug}-${100 + (randomInt() % 900)}`;
}
