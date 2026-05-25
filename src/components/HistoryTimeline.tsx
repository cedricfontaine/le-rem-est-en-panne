"use client";

import { useTranslations, useLocale } from "next-intl";
import type { Incident, ReportsByHourEntry, Locale } from "@/lib/types";
import { IncidentRow } from "@/components/IncidentList";

/** Antenna / broadcast icon to indicate community-sourced reports */
function CommunityIcon({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      fill="none"
      stroke="currentColor"
      viewBox="0 0 24 24"
      aria-hidden
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0"
      />
    </svg>
  );
}

type TimelineItem =
  | { kind: "communityReports"; date: Date; hour: string; count: number; firstAt?: string; lastAt?: string }
  | { kind: "incident"; date: Date; incident: Incident };

interface HistoryTimelineProps {
  reportsByHour: ReportsByHourEntry[];
  recentHistory: Incident[];
  locale?: Locale;
}

export default function HistoryTimeline({
  reportsByHour,
  recentHistory,
  locale: localeProp,
}: HistoryTimelineProps) {
  const t = useTranslations("history");
  const locale = (useLocale() as Locale) || localeProp || "fr";

  const TZ = "America/Toronto";

  const formatDate = (date: Date) => {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: TZ,
    }).format(date);
  };

  /** Format time (no date) for same-day range: "12 h 20" */
  const formatTimeOnly = (date: Date) => {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: TZ,
    }).format(date);
  };

  const toMontrealDay = (d: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

  /** Format range for community reports: first–last if available, else full hour "25 févr., 12 h 00 – 13 h 00" */
  const formatReportRange = (item: { date: Date; firstAt?: string; lastAt?: string }) => {
    if (item.firstAt && item.lastAt) {
      const first = new Date(item.firstAt);
      const last = new Date(item.lastAt);
      const sameDay = toMontrealDay(first) === toMontrealDay(last);
      const fmt = new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: TZ,
      });
      if (sameDay) {
        return `${fmt.format(first)} – ${formatTimeOnly(last)}`;
      }
      return `${fmt.format(first)} – ${fmt.format(last)}`;
    }
    const endOfHour = new Date(item.date.getTime() + 60 * 60 * 1000);
    const fmt = new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: TZ,
    });
    return `${fmt.format(item.date)} – ${fmt.format(endOfHour)}`;
  };

  const formatDuration = (start: Date, end: Date | null) => {
    if (!end) return t("ongoing");
    const diff = end.getTime() - start.getTime();
    const minutes = Math.floor(diff / (1000 * 60));
    const hours = Math.floor(minutes / 60);
    if (hours > 0) return `${hours}h ${minutes % 60}min`;
    return `${minutes}min`;
  };

  const sortedItems: TimelineItem[] = [
    ...reportsByHour.map(({ hour, count, firstAt, lastAt }) => ({
      kind: "communityReports" as const,
      date: new Date(hour),
      hour,
      count,
      firstAt,
      lastAt,
    })),
    ...recentHistory.map((incident) => ({
      kind: "incident" as const,
      date: incident.timestamp instanceof Date ? incident.timestamp : new Date(incident.timestamp),
      incident,
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());

  // Merge consecutive community report rows only if gap between waves is ≤ 45 min
  const MAX_GAP_MS = 45 * 60 * 1000;
  const items: TimelineItem[] = [];
  let communityRun: Extract<TimelineItem, { kind: "communityReports" }>[] = [];
  const flushCommunity = () => {
    if (communityRun.length === 0) return;
    if (communityRun.length === 1) {
      items.push(communityRun[0]);
    } else {
      const firstAt = communityRun.reduce(
        (earliest, it) => {
          const t = it.firstAt ? new Date(it.firstAt).getTime() : it.date.getTime();
          return t < earliest ? t : earliest;
        },
        Infinity
      );
      const lastAt = communityRun.reduce(
        (latest, it) => {
          const t = it.lastAt ? new Date(it.lastAt).getTime() : it.date.getTime() + 3600000;
          return t > latest ? t : latest;
        },
        -Infinity
      );
      const count = communityRun.reduce((s, it) => s + it.count, 0);
      items.push({
        kind: "communityReports",
        date: communityRun[communityRun.length - 1]!.date,
        hour: communityRun[communityRun.length - 1]!.hour,
        count,
        firstAt: firstAt !== Infinity ? new Date(firstAt).toISOString() : undefined,
        lastAt: lastAt !== -Infinity ? new Date(lastAt).toISOString() : undefined,
      });
    }
    communityRun = [];
  };
  for (const item of sortedItems) {
    if (item.kind === "communityReports") {
      // List is desc (newest first). So current run's earliest block is run[run.length-1]; new item is older.
      const runEarliestStart =
        communityRun.length > 0
          ? (() => {
              const last = communityRun[communityRun.length - 1]!;
              return last.firstAt ? new Date(last.firstAt).getTime() : last.date.getTime();
            })()
          : 0;
      const newItemEnd = item.lastAt
        ? new Date(item.lastAt).getTime()
        : item.date.getTime() + 3600000;
      const gapMs = runEarliestStart - newItemEnd;
      if (communityRun.length > 0 && gapMs > MAX_GAP_MS) {
        flushCommunity();
      }
      communityRun.push(item);
    } else {
      flushCommunity();
      items.push(item);
    }
  }
  flushCommunity();

  if (items.length === 0) {
    return (
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-8 text-center animate-slide-up">
        <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <svg className="w-8 h-8 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        </div>
        <p className="text-gray-500 font-medium">{t("noIncidents")}</p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden animate-slide-up">
      <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
        <h3 className="font-semibold text-gray-900">{t("title")}</h3>
      </div>
      <div className="divide-y divide-gray-100">
        {items.map((item) => {
          if (item.kind === "communityReports") {
            return (
              <div
                key={item.firstAt && item.lastAt ? `${item.firstAt}-${item.lastAt}` : item.hour}
                className="flex items-center justify-between gap-4 px-5 py-4 bg-sky-50/60"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className="flex-shrink-0 w-9 h-9 rounded-full bg-sky-100 flex items-center justify-center text-sky-600"
                    title={t("communityLabel")}
                  >
                    <CommunityIcon className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <span className="text-xs font-medium text-sky-800 uppercase tracking-wide">
                      {t("communityLabel")}
                    </span>
                    <p className="text-gray-700 text-sm font-medium truncate">
                      {t("reportsInHour", { count: item.count })}
                    </p>
                  </div>
                </div>
                <span className="text-xs text-gray-500 flex-shrink-0 text-right">
                  {formatReportRange({
                    date: item.date,
                    firstAt: item.firstAt,
                    lastAt: item.lastAt,
                  })}
                </span>
              </div>
            );
          }
          return (
            <IncidentRow
              key={item.incident.id}
              incident={item.incident}
              showActive={false}
              formatDate={formatDate}
              formatDuration={formatDuration}
              locale={locale}
            />
          );
        })}
      </div>
    </div>
  );
}
