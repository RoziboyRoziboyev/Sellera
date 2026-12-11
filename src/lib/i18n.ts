/**
 * Oddiy tarjima helperi. MVP faqat o'zbek tilida, lekin hamma UI matni kalit orqali —
 * keyin messages/ru.json va messages/en.json qo'shiladi.
 */
import uz from "../../messages/uz.json";

export type Locale = "uz";

const dictionaries = { uz } as const;

type Dict = typeof uz;
type Join<K, P> = K extends string ? (P extends string ? `${K}.${P}` : never) : never;
type Paths<T> = T extends string ? never : { [K in keyof T]: T[K] extends string ? K : Join<K, Paths<T[K]>> }[keyof T];
export type MessageKey = Paths<Dict>;

export function getMessages(locale: Locale = "uz") {
  return dictionaries[locale];
}

export function t(key: MessageKey, vars?: Record<string, string | number>, locale: Locale = "uz"): string {
  const value = key
    .split(".")
    .reduce<unknown>((node, part) => (node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined), dictionaries[locale]);

  if (typeof value !== "string") return key;
  if (!vars) return value;
  return value.replace(/\{(\w+)\}/g, (match, name: string) => (name in vars ? String(vars[name]) : match));
}
