"use client";

import { useCallback, useEffect, useRef } from "react";
import Script from "next/script";

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          callback: (token: string) => void;
          "expired-callback"?: () => void;
          "error-callback"?: () => void;
          theme?: "light" | "dark" | "auto";
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

interface TurnstileWidgetProps {
  onToken: (token: string | null) => void;
  /** Vidjet yoki skript ishlamadi: forma token kutib o'tirmaydi. */
  onUnavailable?: () => void;
  resetKey: number;
  shouldLoad: boolean;
  siteKey?: string;
}

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() ?? "";

export function resolveTurnstileSiteKey(siteKey?: string): string {
  return siteKey?.trim() || SITE_KEY;
}

export function isTurnstileClientEnabled(siteKey?: string): boolean {
  return Boolean(resolveTurnstileSiteKey(siteKey));
}

/**
 * Cloudflare Turnstile vidjeti (NEXT_PUBLIC_TURNSTILE_SITE_KEY bo'sh bo'lsa ko'rsatilmaydi).
 * Skript faqat `shouldLoad` true bo'lganda (forma yaqinida, CTA bosilganda yoki formaga tegilganda) yuklanadi.
 */
export function TurnstileWidget({
  onToken,
  onUnavailable,
  resetKey,
  shouldLoad,
  siteKey,
}: TurnstileWidgetProps) {
  const effectiveSiteKey = resolveTurnstileSiteKey(siteKey);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  const onUnavailableRef = useRef(onUnavailable);

  useEffect(() => {
    onTokenRef.current = onToken;
    onUnavailableRef.current = onUnavailable;
  }, [onToken, onUnavailable]);

  const renderWidget = useCallback(() => {
    if (
      !shouldLoad ||
      !effectiveSiteKey ||
      !containerRef.current ||
      !window.turnstile
    ) {
      return;
    }
    if (widgetIdRef.current !== null) return;

    widgetIdRef.current = window.turnstile.render(containerRef.current, {
      sitekey: effectiveSiteKey,
      theme: "light",
      callback: (token) => onTokenRef.current(token),
      "expired-callback": () => onTokenRef.current(null),
      "error-callback": () => {
        onTokenRef.current(null);
        onUnavailableRef.current?.();
      },
    });
  }, [shouldLoad, effectiveSiteKey]);

  useEffect(() => {
    if (!effectiveSiteKey || !shouldLoad) return;
    renderWidget();

    return () => {
      if (widgetIdRef.current !== null && window.turnstile) {
        window.turnstile.remove(widgetIdRef.current);
        widgetIdRef.current = null;
      }
    };
  }, [effectiveSiteKey, shouldLoad, renderWidget]);

  useEffect(() => {
    if (!effectiveSiteKey || resetKey === 0) return;
    onTokenRef.current(null);
    if (widgetIdRef.current !== null && window.turnstile) {
      window.turnstile.reset(widgetIdRef.current);
    }
  }, [effectiveSiteKey, resetKey]);

  if (!effectiveSiteKey) {
    return null;
  }

  return (
    <div className="flex min-h-[65px] items-center justify-center">
      {shouldLoad && (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="afterInteractive"
          onReady={renderWidget}
          onError={() => onUnavailableRef.current?.()}
        />
      )}
      <div ref={containerRef} data-testid="turnstile-widget" />
    </div>
  );
}
