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

const INFERRED_BAR_COLOR = "bg-purple-400";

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
  const [showInferred, setShowInferred] = useState(false);

  const totals = stats?.totals;
  const monthCount = stats?.months.length ?? 12;

  // Figures for the current view (official only, or including inferred disruptions).
  const incidentsShown =
    (totals?.incidents ?? 0) +
    (showInferred ? totals?.inferredDisruptions ?? 0 : 0);
  const daysWithoutShown =
    (totals?.daysWithoutIncident ?? 0) -
    (showInferred ? totals?.inferredDisruptions ?? 0 : 0);
  const downtimeShown =
    (totals?.downtimeMinutes ?? 0) +
    (showInferred ? totals?.inferredDowntimeMinutes ?? 0 : 0);
  const reliabilityShown =
    totals && totals.totalDays > 0
      ? Math.round((daysWithoutShown / totals.totalDays) * 1000) / 10
      : 100;

  const monthTotal = (m: MonthlyStatsMonth) =>
    m.total + (showInferred ? m.inferredDisruptions : 0);

  const maxValue = stats ? Math.max(1, ...stats.months.map(monthTotal)) : 1;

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
          {stats && (
            <label className="mt-3 inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showInferred}
                onChange={(e) => setShowInferred(e.target.checked)}
                className="w-4 h-4 accent-emerald-600"
              />
              {t("showInferred")}
            </label>
          )}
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
                {reliabilityShown.toLocaleString(localeTag)}&nbsp;%
              </p>
              <p className="text-gray-600">
                {t("reliabilitySub", { months: monthCount })}
              </p>
              <div className="mt-4 h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-rem-green rounded-full"
                  style={{ width: `${reliabilityShown}%` }}
                />
              </div>
              <p className="mt-2 text-sm text-gray-500">
                {t("daysWithoutIncident", {
                  days: daysWithoutShown,
                  total: totals!.totalDays,
                })}
              </p>
            </div>

            {/* Monthly chart */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
                <h2 className="font-semibold text-gray-900">
                  {t("chartTitle")}
                </h2>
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
                  {showInferred && totals!.inferredDisruptions > 0 && (
                    <span className="flex items-center gap-1">
                      <span
                        className={`w-2.5 h-2.5 rounded-sm ${INFERRED_BAR_COLOR}`}
                      />
                      {t("inferredLabel")}
                    </span>
                  )}
                </div>
                <div className="flex items-end gap-1 sm:gap-2 border-b border-gray-200 pb-px">
                  {stats.months.map((m, i) => {
                    const withYear = m.month === 1 || i === 0;
                    const label = monthLabel(m, localeTag, withYear);
                    const total = monthTotal(m);
                    return (
                      <div
                        key={m.key}
                        className="flex-1 min-w-0 flex flex-col justify-end"
                        title={`${label} — ${m.total} ${t("incidents")}${
                          showInferred && m.inferredDisruptions > 0
                            ? `, ${m.inferredDisruptions} ${t("inferredLabel")}`
                            : ""
                        }`}
                      >
                        <div className="text-center text-xs font-medium text-gray-600 h-4">
                          {total > 0 ? total : ""}
                        </div>
                        <div
                          className="mx-auto w-full max-w-10 flex flex-col-reverse rounded-t-md overflow-hidden"
                          style={{ height: barHeight(total, maxValue) }}
                        >
                          {CHART_ORDER.map((type) =>
                            m.byType[type] > 0 ? (
                              <div
                                key={type}
                                className={`w-full ${BAR_COLORS[type]}`}
                                style={{
                                  height: `${(m.byType[type] / total) * 100}%`,
                                }}
                              />
                            ) : null
                          )}
                          {showInferred && m.inferredDisruptions > 0 && (
                            <div
                              className={`w-full ${INFERRED_BAR_COLOR}`}
                              style={{
                                height: `${(m.inferredDisruptions / total) * 100}%`,
                              }}
                            />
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
              </div>
            </div>

            {/* Key figures */}
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">
                  {incidentsShown}
                </p>
                <p className="text-xs text-gray-500 mt-1">
                  {t("totalIncidents")}
                </p>
                <p className="text-[10px] text-gray-400">
                  {t("periodSub", { months: monthCount })}
                </p>
              </div>
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">
                  {(
                    Math.round((incidentsShown / monthCount) * 10) / 10
                  ).toLocaleString(localeTag)}
                </p>
                <p className="text-xs text-gray-500 mt-1">{t("avgPerMonth")}</p>
                <p className="text-[10px] text-gray-400">
                  {t("periodSub", { months: monthCount })}
                </p>
              </div>
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">
                  {formatDowntime(downtimeShown, localeTag)}
                </p>
                <p className="text-xs text-gray-500 mt-1">{t("downtime")}</p>
                <p className="text-[10px] text-gray-400">
                  {t("periodSub", { months: monthCount })}
                </p>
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
