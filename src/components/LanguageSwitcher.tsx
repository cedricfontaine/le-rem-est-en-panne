"use client";

import { useLocale } from "next-intl";
import { useRouter, usePathname } from "@/i18n/routing";
import type { Locale } from "@/lib/types";

export default function LanguageSwitcher() {
  const locale = useLocale() as Locale;
  const router = useRouter();
  const pathname = usePathname();

  const switchLocale = () => {
    const newLocale = locale === "fr" ? "en" : "fr";
    router.replace(pathname, { locale: newLocale });
  };

  return (
    <button
      onClick={switchLocale}
      className="
        flex items-center gap-1
        text-gray-600
        hover:text-gray-900
        font-medium
        text-sm
        transition-colors
        px-3 py-2
        rounded-lg
        hover:bg-gray-100
      "
      aria-label={`Switch to ${locale === "fr" ? "English" : "Français"}`}
    >
      <span className="text-gray-400">{locale.toUpperCase()}</span>
      <span className="text-gray-300">|</span>
      <span className="text-emerald-600 font-semibold">
        {locale === "fr" ? "EN" : "FR"}
      </span>
    </button>
  );
}
