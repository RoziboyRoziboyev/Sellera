"use client";

import Script from "next/script";

interface PixelScriptProps {
  pixelId: string | null;
  productId: string;
  productName: string;
  priceSom: number;
  trackViewContent?: boolean;
}

/**
 * Inline <script> ichida JSON'ni xavfsiz serializatsiya qiladi (</script> va HTML inyeksiyasini oldini oladi).
 */
export function serializeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * docs/MVP.md 9-bo'lim: Meta Pixel (faqat workspaces.meta_pixel_id mavjud bo'lsa yuklanadi).
 * strategy="afterInteractive" — LCP ni sekinlashtirmaydi.
 */
export function PixelScript({
  pixelId,
  productId,
  productName,
  priceSom,
  trackViewContent = true,
}: PixelScriptProps) {
  if (!pixelId) {
    return null;
  }

  const safePixelId = pixelId.replace(/[^0-9]/g, "");
  if (!safePixelId) {
    return null;
  }

  const viewContentPayload = serializeJsonForScript({
    content_name: productName,
    content_ids: [productId],
    content_type: "product",
    value: priceSom,
    currency: "UZS",
  });

  const viewContentLine = trackViewContent
    ? `fbq('track', 'ViewContent', ${viewContentPayload});`
    : "";

  const inlineScript = `
    !function(f,b,e,v,n,t,s)
    {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
    n.callMethod.apply(n,arguments):n.queue.push(arguments)};
    if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
    n.queue=[];t=b.createElement(e);t.async=!0;
    t.src=v;s=b.getElementsByTagName(e)[0];
    s.parentNode.insertBefore(t,s)}(window, document,'script',
    'https://connect.facebook.net/en_US/fbevents.js');
    fbq('init', '${safePixelId}');
    fbq('track', 'PageView');
    ${viewContentLine}
  `;

  return (
    <Script id={`meta-pixel-${safePixelId}`} strategy="afterInteractive">
      {inlineScript}
    </Script>
  );
}
