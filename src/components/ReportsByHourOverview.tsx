"use client";

import { useTranslations, useLocale } from "next-intl";
import type { ReportsByHourEntry, Locale } from "@/lib/types";

interface ReportsByHourOverviewProps {
  entries: ReportsByHourEntry[];
  locale?: Locale;
}

export default function ReportsByHourOverview({
  entries,
  locale: localeProp,
}: ReportsByHourOverviewProps) {
  const t = useTranslations("history");
  const locale = (useLocale() as Locale) || localeProp || "fr";

  if (entries.length === 0) return null;

  const formatHour = (isoHour: string) => {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(isoHour));
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden animate-slide-up">
      <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
        <h3 className="font-semibold text-gray-900">{t("reportsByHourTitle")}</h3>
      </div>
      <div className="divide-y divide-gray-100">
        {entries.map(({ hour, count }) => (
          <div
            key={hour}
            className="flex items-center justify-between px-5 py-3 text-sm"
          >
            <span className="text-gray-700">{formatHour(hour)}</span>
            <span className="text-gray-500 font-medium">
              {t("reportsInHour", { count })}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
