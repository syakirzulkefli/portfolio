"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

export const sendTrackEvent = (payload: Record<string, string>) => {
  const body = JSON.stringify(payload);

  if (typeof navigator !== "undefined" && "sendBeacon" in navigator) {
    const blob = new Blob([body], { type: "application/json" });
    try { if (navigator.sendBeacon("/api/analytics", blob)) return; } catch { /* Tracking must never interrupt the app. */ }
  }

  void fetch("/api/analytics", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => { /* Best-effort telemetry; offline use should remain quiet. */ });
};

export default function AnalyticsTracker() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;
    const fullPath = pathname;
    const key = `pv:${pathname}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
    } catch { /* Storage may be unavailable in private browsing. */ }

    sendTrackEvent({
      path: fullPath,
      referrer: document.referrer || "",
      screen: `${window.screen.width}x${window.screen.height}`,
      language: navigator.language || "",
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "",
    });
  }, [pathname]);

  return null;
}
