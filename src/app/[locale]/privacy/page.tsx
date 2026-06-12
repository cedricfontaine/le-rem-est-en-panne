"use client";

import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";

export default function PrivacyPage() {
  const t = useTranslations("privacy");
  const locale = useLocale();

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="bg-white border-b border-gray-200">
        <div className="max-w-3xl mx-auto px-4">
          <div className="flex items-center justify-between h-16">
            <Link
              href={`/${locale}`}
              className="text-emerald-600 hover:text-emerald-800 font-medium"
            >
              ← {t("back")}
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-12">
        <h1 className="text-2xl font-bold text-gray-900 mb-4">{t("title")}</h1>
        <p className="text-gray-600 mb-8">{t("intro")}</p>

        <section className="mb-8">
          <h2 className="text-lg font-semibold text-gray-900 mb-2">
            {t("appTitle")}
          </h2>
          <p className="text-gray-600 whitespace-pre-line">{t("appBody")}</p>
        </section>

        <section className="mb-8">
          <h2 className="text-lg font-semibold text-gray-900 mb-2">
            {t("websiteTitle")}
          </h2>
          <p className="text-gray-600 whitespace-pre-line">{t("websiteBody")}</p>
        </section>

        <p className="text-gray-600 mb-8">
          <Link
            href={`/${locale}/contact`}
            className="text-emerald-600 hover:text-emerald-800 font-medium"
          >
            {t("contactLink")} →
          </Link>
        </p>

        <section className="mb-8">
          <h2 className="text-lg font-semibold text-gray-900 mb-2">
            {t("notificationsTitle")}
          </h2>
          <p className="text-gray-600 whitespace-pre-line">{t("notificationsBody")}</p>
        </section>

        <p className="pt-4">
          <Link
            href={`/${locale}`}
            className="text-emerald-600 hover:text-emerald-800 font-medium"
          >
            ← {t("back")}
          </Link>
        </p>
      </main>
    </div>
  );
}
