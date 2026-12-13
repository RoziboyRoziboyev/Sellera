/**
 * Asoschi paneli (/admin) tarjima helperi.
 * Xaridor bundle'iga (messages/uz.json) tushmasligi uchun alohida fayldan va faqat serverda o'qiladi.
 */
import "server-only";
import uzAdmin from "../../../messages/uz.admin.json";

type AdminDict = typeof uzAdmin;
type Join<K, P> = K extends string
  ? P extends string
    ? `${K}.${P}`
    : never
  : never;
type Paths<T> = T extends string
  ? never
  : {
      [K in keyof T]: T[K] extends string ? K : Join<K, Paths<T[K]>>;
    }[keyof T];

export type AdminMessageKey = Paths<AdminDict>;

export function tAdmin(
  key: AdminMessageKey,
  vars?: Record<string, string | number>,
): string {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[part]
          : undefined,
      uzAdmin,
    );

  if (typeof value !== "string") return key;
  if (!vars) return value;
  return value.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}
