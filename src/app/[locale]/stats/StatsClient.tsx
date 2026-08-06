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

function formatMinutes(minutes: number, localeTag: string): string {
  if (minutes < 60) {
    return `${Math.round(minutes).toLocaleString(localeTag)} min`;
  }
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m > 0 ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

function barHeight(value: number, max: number): string {
  if (value === 0) return "0rem";
  return `${Math.max(0.3, (value / max) * MAX_BAR_REM)}rem`;
}

function availabilityColor(pct: number): string {
  if (pct >= 99) return "text-rem-green";
  if (pct >= 95) return "text-rem-orange";
  return "text-rem-red";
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
  const inferredMin = showInferred ? totals?.inferredDowntimeMinutes ?? 0 : 0;
  const inferredDays = showInferred ? totals?.inferredDisruptions ?? 0 : 0;
  const downtimeShown = (totals?.downtimeMinutes ?? 0) + inferredMin;
  const incidentsShown = (totals?.incidents ?? 0) + inferredDays;
  const daysWithoutShown = (totals?.daysWithoutIncident ?? 0) - inferredDays;
  const availableMinutes = Math.max(
    1,
    (totals?.serviceMinutes ?? 1) - (totals?.maintenanceMinutes ?? 0)
  );
  const availabilityShown = Math.max(
    0,
    100 * (1 - downtimeShown / availableMinutes)
  );
  const effectiveHours = Math.max(0, availableMinutes - downtimeShown) / 60;
  const totalHours = availableMinutes / 60;

  const monthTotal = (m: MonthlyStatsMonth) =>
    m.total + (showInferred ? m.inferredDisruptions : 0);

  const monthAvailability = (m: MonthlyStatsMonth) => {
    const available = Math.max(1, m.serviceMinutes - m.maintenanceMinutes);
    const downtime =
      m.downtimeMinutes + (showInferred ? m.inferredDowntimeMinutes : 0);
    return Math.max(0, 100 * (1 - downtime / available));
  };

  const monthEffectiveHours = (m: MonthlyStatsMonth) => {
    const available = Math.max(0, m.serviceMinutes - m.maintenanceMinutes);
    const downtime =
      m.downtimeMinutes + (showInferred ? m.inferredDowntimeMinutes : 0);
    return Math.max(0, available - downtime) / 60;
  };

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
            {/* Availability hero (duration-based) */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 text-center">
              <p className="text-sm font-medium text-gray-500 uppercase tracking-wide">
                {t("availabilityTitle")}
              </p>
              <p className="text-5xl font-extrabold text-rem-green my-2">
                {availabilityShown.toLocaleString(localeTag, {
                  maximumFractionDigits: 2,
                })}
                &nbsp;%
              </p>
              <p className="text-gray-600">{t("availabilitySub")}</p>
              <div className="mt-4 h-2 bg-gray-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-rem-green rounded-full"
                  style={{ width: `${availabilityShown}%` }}
                />
              </div>
              <p className="mt-2 text-sm text-gray-500">
                {t("effectiveHours", {
                  effective: effectiveHours.toLocaleString(localeTag, {
                    maximumFractionDigits: 1,
                  }),
                  total: totalHours.toLocaleString(localeTag, {
                    maximumFractionDigits: 1,
                  }),
                })}
              </p>
              <p className="mt-1 text-xs text-gray-400">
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
                  {totals!.mttrMinutes !== null
                    ? formatMinutes(totals!.mttrMinutes, localeTag)
                    : "—"}
                </p>
                <p className="text-xs text-gray-500 mt-1">{t("mttr")}</p>
                <p className="text-[10px] text-gray-400">
                  {t("mttrSub", { count: totals!.mttrSampleSize })}
                </p>
              </div>
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 text-center">
                <p className="text-2xl font-bold text-gray-900">
                  {formatMinutes(totals!.peakDowntimeMinutes, localeTag)}
                </p>
                <p className="text-xs text-gray-500 mt-1">{t("peakImpact")}</p>
                <p className="text-[10px] text-gray-400">
                  {t("peakDefinition")}
                </p>
              </div>
            </div>

            {/* Monthly availability */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
                <h2 className="font-semibold text-gray-900">
                  {t("monthlyTitle")}
                </h2>
              </div>
              <div className="divide-y divide-gray-100">
                <div className="px-5 py-2 flex items-center text-xs font-medium text-gray-400 uppercase tracking-wide">
                  <span className="flex-1">{t("colMonth")}</span>
                  <span className="w-20 text-right">{t("colAvailability")}</span>
                  <span className="w-28 text-right">{t("colHours")}</span>
                </div>
                {[...stats.months].reverse().map((m) => {
                  const pct = monthAvailability(m);
                  return (
                    <div
                      key={m.key}
                      className="px-5 py-2.5 flex items-center text-sm"
                    >
                      <span className="flex-1 text-gray-700">
                        {monthLabel(m, localeTag, true)}
                      </span>
                      <span
                        className={`w-20 text-right font-semibold ${availabilityColor(pct)}`}
                      >
                        {pct.toLocaleString(localeTag, {
                          maximumFractionDigits: 1,
                        })}
                        &nbsp;%
                      </span>
                      <span className="w-28 text-right text-gray-600">
                        {Math.round(monthEffectiveHours(m)).toLocaleString(localeTag)}
                        &nbsp;/&nbsp;
                        {Math.round(
                          Math.max(0, m.serviceMinutes - m.maintenanceMinutes) / 60
                        ).toLocaleString(localeTag)}
                        &nbsp;h
                      </span>
                    </div>
                  );
                })}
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
