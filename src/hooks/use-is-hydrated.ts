import { useSyncExternalStore } from "react";

const emptySubscribe = () => () => {};

/**
 * React sahifaga ulanganini bildiradi. Ulanguncha bosilgan tugma formani brauzerning o'ziga yuborib
 * qo'yadi va maydonlar (parol, telefon) sahifa manziliga chiqadi: tugma shungacha o'chiq turadi.
 */
export function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}
