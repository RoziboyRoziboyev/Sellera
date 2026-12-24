/**
 * Sotuvchi kabineti (/kabinet) tarjima helperi.
 * Xaridor bundle'iga (messages/uz.json) tushmasligi uchun alohida fayldan va faqat serverda o'qiladi.
 */
import "server-only";
import uzSeller from "../../../messages/uz.seller.json";

type SellerDict = typeof uzSeller;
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

export type SellerMessageKey = Paths<SellerDict>;

export function tSeller(
  key: SellerMessageKey,
  vars?: Record<string, string | number>,
): string {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[part]
          : undefined,
      uzSeller,
    );

  if (typeof value !== "string") return key;
  if (!vars) return value;
  return value.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in vars ? String(vars[name]) : match,
  );
}

/** Mijoz komponentiga butun bo'limni uzatish uchun (ko'p yozuvli formalar). */
export function getSellerMessages(): SellerDict["seller"] {
  return uzSeller.seller;
}

export function tSellerDynamic(key: string): string {
  const value = key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[part]
          : undefined,
      uzSeller,
    );
  return typeof value === "string" ? value : key;
}
