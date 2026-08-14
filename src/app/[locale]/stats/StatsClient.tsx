"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { stripUnsubscribeSuffix } from "@/lib/format";
import type {
  IncidentCause,
  MonthlyStatsMonth,
  MonthlyStatsResponse,
  StatsRange,
  StatsSlot,
} from "@/lib/types";

const BAR_COLORS = {
  panne: "bg-rem-red",
  perturbation: "bg-rem-orange",
  deviation: "bg-rem-blue",
  maintenance: "bg-gray-400",
} as const;

const TYPE_HEX = {
  panne: "#DC2626",
  perturbation: "#F59E0B",
  deviation: "#0072BC",
  maintenance: "#9CA3AF",
} as const;

const INFERRED_BAR_COLOR = "bg-purple-400";

const CAUSE_ORDER: IncidentCause[] = [
  "materiel_roulant",
  "signalisation",
  "portes",
  "meteo",
  "alimentation",
  "equipement",
  "technique",
  "externe",
  "autre",
];

const CAUSE_COLORS: Record<IncidentCause, string> = {
  materiel_roulant: "bg-rose-500",
  signalisation: "bg-sky-500",
  portes: "bg-amber-600",
  meteo: "bg-cyan-400",
  alimentation: "bg-yellow-400",
  equipement: "bg-indigo-500",
  technique: "bg-violet-400",
  externe: "bg-orange-500",
  autre: "bg-gray-400",
};

type ChartType = keyof typeof BAR_COLORS;
const CHART_ORDER: ChartType[] = [
  "panne",
  "perturbation",
  "deviation",
  "maintenance",
];

const RANGE_DAYS: Record<StatsRange, number> = { "30": 30, "90": 90, "365": 365 };

/** Max bar height in rem (full container is taller to leave room for counts). */
const MAX_BAR_REM = 9;

/** Official availability target announced by CDPQ Infra (communiqué, nov. 2024). */
const TARGET_AVAILABILITY_PCT = 99;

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

function outageDateLabel(iso: string, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "America/Toronto",
  }).format(new Date(iso));
}

/** Dot color for a timeline event (recovery notices in green). */
const EVENT_DOT_COLORS: Record<string, string> = {
  ...BAR_COLORS,
  reprise: "bg-rem-green",
  reprise_graduelle: "bg-rem-green",
};

/** "16 h 29" for same-day events, "18 juill. 2026, 1 h 00" when the event
 * falls on a different day than the chain start. */
function eventTimeLabel(
  iso: string,
  chainStartIso: string,
  localeTag: string
): string {
  const time = new Intl.DateTimeFormat(localeTag, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Toronto",
  }).format(new Date(iso));
  if (outageDateLabel(iso, localeTag) === outageDateLabel(chainStartIso, localeTag)) {
    return time;
  }
  return `${outageDateLabel(iso, localeTag)}, ${time}`;
}

function availabilityColor(pct: number): string {
  if (pct >= 99) return "text-rem-green";
  if (pct >= 95) return "text-rem-orange";
  return "text-rem-red";
}

/** Signed percentage-point delta, e.g. "+1,2" / "-0,4". */
function formatDelta(points: number, localeTag: string): string {
  const abs = Math.abs(points).toLocaleString(localeTag, {
    maximumFractionDigits: 1,
  });
  return `${points >= 0 ? "+" : "-"}${abs}`;
}

function FilterGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  disabledTitle,
}: {
  label: string;
  /** [value, label, disabled?] — disabled options are shown greyed out. */
  options: [T, string, boolean?][];
  value: T;
  onChange: (_value: T) => void;
  disabledTitle?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-medium text-gray-500">{label}</span>
      <div className="inline-flex bg-gray-100 rounded-lg p-0.5">
        {options.map(([optionValue, optionLabel, disabled]) => (
          <button
            key={optionValue}
            onClick={() => onChange(optionValue)}
            disabled={disabled}
            title={disabled ? disabledTitle : undefined}
            className={`px-3 py-1 text-xs rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              value === optionValue
                ? "bg-white shadow-sm font-semibold text-gray-900"
                : "text-gray-500 hover:text-gray-800"
            }`}
          >
            {optionLabel}
          </button>
        ))}
      </div>
    </div>
  );
}

export default function StatsClient({ stats: initialStats }: Props) {
  const t = useTranslations("stats");
  const th = useTranslations("history");
  const locale = useLocale();
  const localeTag = locale === "fr" ? "fr-CA" : "en-CA";
  const [showInferred, setShowInferred] = useState(false);
  const [range, setRange] = useState<StatsRange>(initialStats?.range ?? "365");
  const [slot, setSlot] = useState<StatsSlot>("all");
  const [stats, setStats] = useState(initialStats);
  const [loading, setLoading] = useState(false);

  // Refetch when a filter leaves the default view (the SSR payload covers it).
  useEffect(() => {
    if (range === (initialStats?.range ?? "365") && slot === "all") {
      setStats(initialStats);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetch(`/api/stats/monthly?range=${range}&slot=${slot}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!cancelled) {
          setStats(json);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range, slot, initialStats]);

  const totals = stats?.totals;

  // A range is selectable only once data covers its full window (data starts
  // at stats.dataStart); wider ranges are shown greyed out until then.
  const rangeEnabled = (r: StatsRange): boolean => {
    if (!initialStats?.dataStart) return true;
    const todayKey = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Toronto",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
    const threshold = new Date(
      Date.parse(`${todayKey}T12:00:00Z`) - (RANGE_DAYS[r] - 1) * 86400000
    )
      .toISOString()
      .slice(0, 10);
    return initialStats.dataStart <= threshold;
  };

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

  // Trend: availability of the current month vs the previous one, in
  // percentage points (follows the inferred-disruptions toggle).
  const trend = (() => {
    if (!stats || stats.months.length < 2) return null;
    const curr = stats.months[stats.months.length - 1];
    const prev = stats.months[stats.months.length - 2];
    return {
      points: monthAvailability(curr) - monthAvailability(prev),
      monthLabel: monthLabel(prev, localeTag, true),
    };
  })();

  const maxValue = stats ? Math.max(1, ...stats.months.map(monthTotal)) : 1;

  // Type breakdown for the donut (sums over the filtered months).
  const typeTotals = CHART_ORDER.map((type) => ({
    type,
    count:
      stats?.months.reduce((acc, m) => acc + m.byType[type], 0) ?? 0,
  }));
  const typeGrandTotal = typeTotals.reduce((acc, s) => acc + s.count, 0);

  const causeEntries = stats
    ? CAUSE_ORDER.map((cause) => ({
        cause,
        count: stats.byCause[cause] ?? 0,
      })).filter((e) => e.count > 0)
    : [];
  const causeGrandTotal = causeEntries.reduce((acc, e) => acc + e.count, 0);
  const causeMax = Math.max(1, ...causeEntries.map((e) => e.count));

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
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3">
            <FilterGroup<StatsRange>
              label={t("rangeLabel")}
              options={[
                ["30", t("range30"), !rangeEnabled("30")],
                ["90", t("range90"), !rangeEnabled("90")],
                ["365", t("range365"), !rangeEnabled("365")],
              ]}
              value={range}
              onChange={setRange}
              disabledTitle={t("rangeNotEnoughData")}
            />
            <FilterGroup<StatsSlot>
              label={t("slotLabel")}
              options={[
                ["all", t("slotAll")],
                ["peak", t("slotPeak")],
                ["offpeak", t("slotOffpeak")],
              ]}
              value={slot}
              onChange={setSlot}
            />
            {stats && (
              <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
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
        </div>

        {!stats ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-8 text-center text-red-800 font-medium">
            {t("error")}
          </div>
        ) : (
          <div
            className={`space-y-6 transition-opacity ${loading ? "opacity-50 pointer-events-none" : ""}`}
          >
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
              <div className="relative mt-4 h-2 bg-gray-100 rounded-full">
                <div
                  className="h-full bg-rem-green rounded-full"
                  style={{ width: `${availabilityShown}%` }}
                />
                <div
                  className="absolute -inset-y-0.5 w-0.5 bg-gray-500 rounded-full"
                  style={{ left: `${TARGET_AVAILABILITY_PCT}%` }}
                  title={t("targetLabel", { target: TARGET_AVAILABILITY_PCT })}
                />
              </div>
              <p className="mt-2 text-xs text-gray-500">
                {t("targetLabel", { target: TARGET_AVAILABILITY_PCT })}{" "}
                <span
                  className={`font-semibold ${
                    availabilityShown >= TARGET_AVAILABILITY_PCT
                      ? "text-rem-green"
                      : "text-rem-red"
                  }`}
                >
                  ({formatDelta(availabilityShown - TARGET_AVAILABILITY_PCT, localeTag)}&nbsp;pt)
                </span>
              </p>
              {trend && (
                <p
                  className={`mt-1 text-xs font-medium ${
                    trend.points >= 0 ? "text-rem-green" : "text-rem-red"
                  }`}
                >
                  {trend.points >= 0 ? "▲" : "▼"}{" "}
                  {t("trendVsLastMonth", {
                    delta: formatDelta(trend.points, localeTag),
                    month: trend.monthLabel,
                  })}
                </p>
              )}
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

            {/* Breakdown by type and cause */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
                <h2 className="font-semibold text-gray-900">
                  {t("breakdownTitle")}
                </h2>
              </div>
              <div className="p-5 grid gap-6 sm:grid-cols-2">
                {/* Donut by type */}
                <div>
                  <h3 className="text-sm font-medium text-gray-700 mb-3">
                    {t("byTypeTitle")}
                  </h3>
                  {typeGrandTotal === 0 ? (
                    <p className="text-sm text-gray-400">{t("noData")}</p>
                  ) : (
                    <div className="flex items-center gap-4">
                      <svg viewBox="0 0 42 42" className="w-28 h-28 shrink-0">
                        <circle
                          cx="21"
                          cy="21"
                          r="15.9155"
                          fill="none"
                          stroke="#F3F4F6"
                          strokeWidth="6"
                        />
                        {(() => {
                          let cumulative = 0;
                          return typeTotals
                            .filter((s) => s.count > 0)
                            .map((s) => {
                              const pct = (s.count / typeGrandTotal) * 100;
                              const dashoffset = 25 - cumulative;
                              cumulative += pct;
                              return (
                                <circle
                                  key={s.type}
                                  cx="21"
                                  cy="21"
                                  r="15.9155"
                                  fill="none"
                                  stroke={TYPE_HEX[s.type]}
                                  strokeWidth="6"
                                  strokeDasharray={`${pct} ${100 - pct}`}
                                  strokeDashoffset={dashoffset}
                                />
                              );
                            });
                        })()}
                        <text
                          x="21"
                          y="21"
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="fill-gray-900"
                          fontSize="8"
                          fontWeight="700"
                        >
                          {typeGrandTotal}
                        </text>
                      </svg>
                      <ul className="space-y-1 text-xs text-gray-600">
                        {typeTotals
                          .filter((s) => s.count > 0)
                          .map((s) => (
                            <li key={s.type} className="flex items-center gap-1.5">
                              <span
                                className={`w-2.5 h-2.5 rounded-sm ${BAR_COLORS[s.type]}`}
                              />
                              {th(`types.${s.type}`)}
                              <span className="text-gray-400">
                                {s.count} (
                                {Math.round((s.count / typeGrandTotal) * 100)}
                                &nbsp;%)
                              </span>
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Bars by cause */}
                <div>
                  <h3 className="text-sm font-medium text-gray-700 mb-3">
                    {t("byCauseTitle")}
                  </h3>
                  {causeEntries.length === 0 ? (
                    <p className="text-sm text-gray-400">{t("noData")}</p>
                  ) : (
                    <ul className="space-y-2">
                      {causeEntries.map((e) => (
                        <li key={e.cause} className="text-xs">
                          <div className="flex items-center justify-between text-gray-600 mb-0.5">
                            <span className="flex items-center gap-1.5">
                              <span
                                className={`w-2.5 h-2.5 rounded-sm ${CAUSE_COLORS[e.cause]}`}
                              />
                              {t(`causes.${e.cause}`)}
                            </span>
                            <span className="text-gray-400">
                              {e.count} (
                              {Math.round((e.count / causeGrandTotal) * 100)}
                              &nbsp;%)
                            </span>
                          </div>
                          <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${CAUSE_COLORS[e.cause]}`}
                              style={{ width: `${(e.count / causeMax) * 100}%` }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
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
                  {t("periodSub", { days: totals!.totalDays })}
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

            {/* Top outages */}
            {(stats.topOutages?.length ?? 0) > 0 && (
              <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
                  <h2 className="font-semibold text-gray-900">
                    {t("topOutagesTitle")}
                  </h2>
                </div>
                <ul className="divide-y divide-gray-100">
                  {stats.topOutages.map((o, i) => (
                    <li key={o.chainId} className="px-5 py-3 flex items-start gap-3">
                      <span className="w-5 shrink-0 pt-0.5 text-sm font-bold text-gray-400">
                        {i + 1}.
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                          <span className="font-semibold text-gray-900">
                            {formatMinutes(o.durationMinutes, localeTag)}
                            {o.ongoing && ` (${th("ongoing")})`}
                          </span>
                          <span
                            className={`w-2.5 h-2.5 rounded-sm ${BAR_COLORS[o.type as ChartType]}`}
                          />
                          <span className="text-gray-600">
                            {th(`types.${o.type}`)}
                          </span>
                          <span className="text-gray-400">
                            · {t(`causes.${o.cause}`)}
                          </span>
                          <span className="text-gray-400">
                            · {outageDateLabel(o.start, localeTag)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-gray-500 line-clamp-2">
                          {o.description}
                        </p>
                        {o.events.length > 1 && (
                          <ol className="mt-2 ml-1 space-y-1.5 border-l-2 border-gray-200 pl-3">
                            {o.events.map((e, j) => (
                              <li key={j} className="relative text-xs">
                                <span
                                  className={`absolute -left-[17px] top-1 h-2 w-2 rounded-full ${EVENT_DOT_COLORS[e.type] ?? "bg-gray-400"}`}
                                />
                                <span className="font-medium text-gray-600">
                                  {eventTimeLabel(e.at, o.start, localeTag)}
                                </span>{" "}
                                <span className="text-gray-400">
                                  · {th(`types.${e.type}`)}
                                </span>
                                <span className="block text-gray-500 line-clamp-2">
                                  {stripUnsubscribeSuffix(e.text)}
                                </span>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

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
          </div>
        )}
      </main>
    </div>
  );
}
