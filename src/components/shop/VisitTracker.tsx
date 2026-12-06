"use client";

import { useEffect, useRef } from "react";
import { captureLandingAttribution } from "@/lib/tracking/attribution";

interface VisitTrackerProps {
  funnelId: string;
}

/**
 * Landing ochilganda:
 * - UTM, fbclid, fb_* ni sessionStorage'ga saqlaydi;
 * - visitor_id (30 kun) va _fbp/_fbc cookie'larini yangilaydi;
 * - POST /api/v1/visits ga navigator.sendBeacon orqali yozuv yuboradi.
 */
export function VisitTracker({ funnelId }: VisitTrackerProps) {
  const sentRef = useRef(false);

  useEffect(() => {
    if (sentRef.current) return;
    sentRef.current = true;

    const { visitorId, attribution } = captureLandingAttribution();

    const payload = JSON.stringify({
      funnelId,
      visitorId,
      utm:
        Object.keys(attribution.utm).length > 0 ? attribution.utm : undefined,
      fbAdId: attribution.fb.adId,
    });

    try {
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.sendBeacon === "function"
      ) {
        const queued = navigator.sendBeacon("/api/v1/visits", payload);
        if (queued) return;
      }
    } catch {
      // Fallback to keepalive fetch below
    }

    void fetch("/api/v1/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {
      // Visit telemetry xatosi xaridor oqimini to'xtatmasligi kerak
    });
  }, [funnelId]);

  return null;
}
