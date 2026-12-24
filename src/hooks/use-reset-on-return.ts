import { useEffect, useRef } from "react";

/**
 * Muvaffaqiyatli yuborilgandan keyin forma tugmasi navigatsiya tugaguncha qulflangan turadi.
 * `cacheComponents` rejimida Next.js oldingi sahifa holatini saqlab qoladi (React Activity),
 * shuning uchun xaridor "orqaga" qaytsa tugma abadiy qulflangan bo'lib qoladi.
 * Sahifa yashirilganda (effect tozalanishi) va brauzer keshidan (bfcache) qaytganda holat tozalanadi.
 */
export function useResetOnReturn(reset: () => void): void {
  const resetRef = useRef(reset);

  useEffect(() => {
    resetRef.current = reset;
  }, [reset]);

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) resetRef.current();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      resetRef.current();
    };
  }, []);
}
