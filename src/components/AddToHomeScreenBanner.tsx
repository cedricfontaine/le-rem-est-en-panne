"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";

const STORAGE_KEY = "rem-pwa-banner-dismissed";

export default function AddToHomeScreenBanner() {
  const t = useTranslations("pwa");
  const [visible, setVisible] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    // Don't show if already running as installed PWA
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(standalone);

    if (standalone) return;

    // Don't show if user dismissed the banner
    try {
      const dismissed = localStorage.getItem(STORAGE_KEY);
      if (dismissed) {
        const dismissedAt = parseInt(dismissed, 10);
        // Show again after 7 days
        if (Date.now() - dismissedAt < 7 * 24 * 60 * 60 * 1000) return;
      }
    } catch {
      // localStorage not available
    }

    // Only show on mobile
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (!isMobile) return;

    // Small delay so we don't flash the banner on load
    const timer = setTimeout(() => setVisible(true), 2000);
    return () => clearTimeout(timer);
  }, []);

  const handleDismiss = () => {
    setVisible(false);
    try {
      localStorage.setItem(STORAGE_KEY, Date.now().toString());
    } catch {
      // ignore
    }
  };

  if (!visible || isStandalone) return null;

  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isAndroid = /Android/i.test(navigator.userAgent);

  return (
    <div
      role="banner"
      className="fixed bottom-0 left-0 right-0 z-40 bg-emerald-700 text-white shadow-lg safe-area-pb"
      style={{ paddingBottom: "env(safe-area-inset-bottom, 0)" }}
    >
      <div className="max-w-3xl mx-auto px-4 py-3">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <p className="font-semibold text-sm">{t("addToHomeScreen")}</p>
            <p className="text-sm text-emerald-100 mt-0.5">{t("installPrompt")}</p>
            {isIOS && (
              <p className="text-xs text-emerald-200 mt-1">{t("iosInstructions")}</p>
            )}
            {isAndroid && (
              <p className="text-xs text-emerald-200 mt-1">{t("androidInstructions")}</p>
            )}
          </div>
          <button
            type="button"
            onClick={handleDismiss}
            className="shrink-0 p-1 rounded-md hover:bg-emerald-600 text-white/90 hover:text-white transition-colors"
            aria-label={t("dismiss")}
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}
