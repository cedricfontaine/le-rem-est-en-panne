"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";

const STORAGE_KEY = "rem-pwa-banner-dismissed";

export default function AddToHomeScreenBanner() {
  const t = useTranslations("pwa");
  const [showBanner, setShowBanner] = useState<boolean | null>(null);

  useEffect(() => {
    // Compute once: standalone, native app, dismissed, mobile
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    const inNativeApp = /REM-Status-Android/i.test(navigator.userAgent);
    if (standalone || inNativeApp) {
      const timer = setTimeout(() => setShowBanner(false), 0);
      return () => clearTimeout(timer);
    }

    let shouldShow = false;
    try {
      const dismissed = localStorage.getItem(STORAGE_KEY);
      if (dismissed) {
        const dismissedAt = parseInt(dismissed, 10);
        if (Date.now() - dismissedAt < 7 * 24 * 60 * 60 * 1000) shouldShow = false;
        else shouldShow = true;
      } else {
        shouldShow = true;
      }
    } catch {
      shouldShow = true;
    }

    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (!isMobile) shouldShow = false;

    // Defer setState to avoid synchronous setState in effect (react-hooks/set-state-in-effect)
    const delay = shouldShow ? 2000 : 0;
    const timer = setTimeout(() => setShowBanner(shouldShow), delay);
    return () => clearTimeout(timer);
  }, []);

  const handleDismiss = () => {
    setShowBanner(false);
    try {
      localStorage.setItem(STORAGE_KEY, Date.now().toString());
    } catch {
      // ignore
    }
  };

  if (showBanner !== true) return null;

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
