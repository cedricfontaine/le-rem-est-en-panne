"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import type { MonthlyStatsMonth, MonthlyStatsResponse } from "@/lib/types";

const BAR_COLORS = {
  panne: "bg-rem-red",
  perturbation: "bg-rem-orange",
  deviation: "bg-rem-blue",
  maintenance: "bg-gray-400",
} as const;

const COMMUNITY_BAR_COLOR = "bg-emerald-300";

type ChartType = keyof typeof BAR_COLORS;
const CHART_ORDER: ChartType[] = [
  "panne",
  "perturbation",
  "deviation",
  "maintenance",
];

/** Max bar height in rem (full container is taller to leave room for counts). */
const MAX_BAR_REM = 9;

interface Props {
  stats: MonthlyStatsResponse | null;
}

function monthLabel(
  month: MonthlyStatsMonth,
  localeTag: string,
  withYear: boolean
): string {
  return new Intl.DateTimeFormat(localeTag, {
    month: "short",
    ...(withYear ? { year: "2-digit" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(month.year, month.month - 1, 15)));
}

function formatDowntime(minutes: number, localeTag: string): string {
  const hours = Math.round((minutes / 60) * 10) / 10;
  return `${hours.toLocaleString(localeTag)} h`;
}

function barHeight(value: number, max: number): string {
  if (value === 0) return "0rem";
  return `${Math.max(0.3, (value / max) * MAX_BAR_REM)}rem`;
}

export default function StatsClient({ stats }: Props) {
  const t = useTranslations("stats");
  const th = useTranslations("history");
  const locale = useLocale();
  const localeTag = locale === "fr" ? "fr-CA" : "en-CA";
  const [showCommunity, setShowCommunity] = useState(false);

  const maxValue = stats
    ? Math.max(
        1,
        ...stats.months.map((m) =>
          showCommunity ? Math.max(m.total, m.communityReports) : m.total
        )
      )
    : 1;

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

      <main className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 mb-1">
            {t("title")}
          </h1>
          <p className="text-gray-600">{t("subtitle")}</p>
        </div>

        {!stats ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-8 text-center text-red-800 font-medium">
            {t("error")}
          </div>
        ) : (
          <>
            {/* Reliability hero */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 text-center">
              <p className="text-sm font-medium text-gray-500 uppercase tracking-wide">
                {t("reliabilityTitle")}
              </p>
              <p className="text-5xl font-extrabold text-rem-green my-2">
                {stats.totals.reliabilityPct.toLocaleString(localeTag)}&nbsp;%
              </p>
              <p className="text-gray-600">{t("reliabilitySub")}</p>
              <div className="mt-4 h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-rem-green rounded-full"
                  style={{ width: `${stats.totals.reliabilityPct}%` }}
                />
              </div>
              <p className="mt-2 text-sm text-gray-500">
                {t("daysWithoutIncident", {
                  days: stats.totals.daysWithoutIncident,
                  total: stats.totals.totalDays,
                })}
              </p>
            </div>

            {/* Monthly chart */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="bg-gray-50 px-5 py-3 border-b border-gray-100 flex items-center justify-between gap-2 flex-wrap">
                <h2 className="font-semibold text-gray-900">
                  {t("chartTitle")}
                </h2>
                <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showCommunity}
                    onChange={(e) => setShowCommunity(e.target.checked)}
                    className="w-4 h-4 accent-emerald-600"
                  />
                  {t("showCommunity")}
                </label>
              </div>
              <div className="p-5">
                <div className="flex items-center gap-x-3 gap-y-1 text-xs text-gray-600 flex-wrap mb-4">
                  {CHART_ORDER.map((type) => (
                    <span key={type} className="flex items-center gap-1">
                      <span
                        className={`w-2.5 h-2.5 rounded-sm ${BAR_COLORS[type]}`}
                      />
                      {th(`types.${type}`)}
                    </span>
                  ))}
                  {showCommunity && (
                    <span className="flex items-center gap-1">
                      <span
                        className={`w-2.5 h-2.5 rounded-sm ${COMMUNITY_BAR_COLOR}`}
                      />
                      {th("communityLabel")}
                    </span>
                  )}
                </div>
                <div className="flex items-end gap-1 sm:gap-2 border-b border-gray-200 pb-px">
                  {stats.months.map((m, i) => {
                    const withYear = m.month === 1 || i === 0;
                    const label = monthLabel(m, localeTag, withYear);
                    return (
                      <div
                        key={m.key}
                        className="flex-1 min-w-0 flex flex-col justify-end"
                        title={`${label} — ${m.total} ${t("incidents")}${
                          showCommunity
                            ? `, ${m.communityReports} ${t("communityReports")}`
                            : ""
                        }`}
                      >
                        <div className="flex items-end justify-center gap-0.5">
                          <div className="flex-1 max-w-10 flex flex-col justify-end">
                            <div className="text-center text-xs font-medium text-gray-600 h-4 truncate">
                              {m.total > 0 ? m.total : ""}
                            </div>
                            <div
                              className="w-full flex flex-col-reverse rounded-t-md overflow-hidden"
                              style={{ height: barHeight(m.total, maxValue) }}
                            >
                              {CHART_ORDER.map((type) =>
                                m.byType[type] > 0 ? (
                                  <div
                                    key={type}
                                    className={`w-full ${BAR_COLORS[type]}`}
                                    style={{
                                      height: `${(m.byType[type] / m.total) * 100}%`,
                                    }}
                                  />
                                ) : null
                              )}
                            </div>
                          </div>
                          {showCommunity && (
                            <div className="flex-1 max-w-10 flex flex-col justify-end">
                              <div className="text-center text-[10px] font-medium text-emerald-700 h-4 truncate">
                                {m.communityReports > 0
                                  ? m.communityReports
                                  : ""}
                              </div>
                              <div
                                className={`w-full rounded-t-md ${COMMUNITY_BAR_COLOR}`}
                                style={{
                                  height: barHeight(
                                    m.communityReports,
                                    maxValue
                                  ),
                                }}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex gap-1 sm:gap-2 mt-1">
                  {stats.months.map((m, i) => (
                    <div
                      key={m.key}
                      className="flex-1 min-w-0 text-center text-[10px] text-gray-500 truncate"
                    >
                      {monthLabel(m, localeTag, m.month === 1 || i === 0)}
                    </div>
                  ))}
                </div>
                {showCommunity && (
                  <p className="mt-3 text-xs text-gray-500">
                    {t("communityHint")}
                  </p>
                )}
              </div>
            </div>

            {/* Key figures */}
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">
                  {stats.totals.incidents}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {t("totalIncidents")}
                </p>
                <p className="text-[10px] text-gray-400">{t("periodSub")}</p>
              </div>
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">
                  {(Math.round((stats.totals.incidents / 12) * 10) / 10).toLocaleString(localeTag)}
                </p>
                <p className="text-xs text-gray-500 mt-1">{t("avgPerMonth")}</p>
                <p className="text-[10px] text-gray-400">{t("periodSub")}</p>
              </div>
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">
                  {formatDowntime(stats.totals.downtimeMinutes, localeTag)}
                </p>
                <p className="text-xs text-gray-500 mt-1">{t("downtime")}</p>
                <p className="text-[10px] text-gray-400">{t("periodSub")}</p>
              </div>
            </div>

            <p className="text-xs text-gray-500 text-center">
              {t("methodology")}
            </p>
          </>
        )}
      </main>
    </div>
  );
}
