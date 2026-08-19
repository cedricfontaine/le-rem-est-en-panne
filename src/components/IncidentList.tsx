"use client";

import { useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import type { Incident, IncidentType, Locale } from "@/lib/types";
import { getSectionLabel, getStationName, getLinesForSections } from "@/lib/stations";
import { stripUnsubscribeSuffix } from "@/lib/format";

interface IncidentListProps {
  incidents: Incident[];
  showActive?: boolean;
}

function getTypeConfig(type: string, isActive: boolean) {
  if (isActive) {
    if (type === "panne") {
      return {
        bg: "bg-red-50",
        border: "border-red-200",
        badge: "bg-red-100 text-red-800",
        dot: "bg-red-500",
      };
    }
    if (type === "deviation") {
      return {
        bg: "bg-blue-50",
        border: "border-blue-200",
        badge: "bg-blue-100 text-blue-800",
        dot: "bg-blue-500",
      };
    }
    if (type === "maintenance") {
      return {
        bg: "bg-sky-50",
        border: "border-sky-200",
        badge: "bg-sky-100 text-sky-800",
        dot: "bg-sky-500",
      };
    }
    return {
      bg: "bg-amber-50",
      border: "border-amber-200",
      badge: "bg-amber-100 text-amber-800",
      dot: "bg-amber-500",
    };
  }
  return {
    bg: "bg-white",
    border: "border-gray-100",
    badge: "bg-gray-100 text-gray-700",
    dot: "bg-gray-400",
  };
}

export function IncidentRow({
  incident,
  showActive: _showActive = false,
  formatDate,
  formatDuration,
  locale,
}: {
  incident: Incident;
  showActive?: boolean;
  formatDate: (_d: Date) => string;
  formatDuration: (_start: Date, _end: Date | null) => string;
  locale: Locale;
}) {
  const t = useTranslations("history");
  const config = getTypeConfig(incident.type, incident.isActive);
  const [expanded, setExpanded] = useState(false);
  const description = stripUnsubscribeSuffix(incident.description);
  const hasMoreSections = incident.affectedSections.length > 3;
  const chainEvents = incident.chainEvents ?? [];
  const hasTimeline = chainEvents.length > 1;
  const isExpandable = description.length > 120 || hasMoreSections || hasTimeline;
  const startedAt =
    incident.startedAt &&
    incident.startedAt.getTime() !== incident.timestamp.getTime()
      ? incident.startedAt
      : null;
  const formatEventTime = (date: Date) =>
    new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "America/Toronto",
    }).format(date);
  const visibleSections =
    expanded || !hasMoreSections
      ? incident.affectedSections
      : incident.affectedSections.slice(0, 3);
  const affectedLines = getLinesForSections(incident.affectedSections);
  return (
    <button
      type="button"
      onClick={() => isExpandable && setExpanded((v) => !v)}
      aria-expanded={isExpandable ? expanded : undefined}
      aria-label={isExpandable ? t("expandDetails") : undefined}
      disabled={!isExpandable}
      className={`${config.bg} p-5 transition-colors w-full text-left block ${
        isExpandable
          ? "hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none cursor-pointer"
          : "cursor-default"
      }`}
    >
      <div className="flex items-start justify-between gap-4 mb-2">
        <div className="flex items-center gap-2 flex-wrap">
          {incident.isActive && (
            <span className={`w-2 h-2 ${config.dot} rounded-full animate-pulse`}></span>
          )}
          <span className={`text-xs font-semibold uppercase px-2 py-0.5 rounded ${config.badge}`}>
            {t(`types.${incident.type}` as `types.${IncidentType}`)}
          </span>
          {affectedLines.map((line) => (
            <span
              key={line}
              className="text-xs font-semibold uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800"
            >
              {line.toUpperCase()}
            </span>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-500">
            {formatDate(incident.timestamp)}
          </span>
          {isExpandable && (
            <svg
              className={`w-4 h-4 text-gray-400 transition-transform ${expanded ? "rotate-180" : ""}`}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          )}
        </div>
      </div>
      <p className={`text-gray-800 text-sm mb-3 ${expanded ? "" : "line-clamp-2"}`}>
        {description}
      </p>
      {startedAt && (
        <p className="text-xs text-gray-500 mb-3">
          {t("startedAt")}: {formatDate(startedAt)}
        </p>
      )}
      {expanded && hasTimeline && (
        <div className="mb-3 border-l-2 border-gray-200 pl-3 space-y-2">
          <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
            {t("timeline")}
          </p>
          {chainEvents.map((event) => (
            <div key={event.id} className="flex items-start gap-2">
              <span className="text-xs text-gray-400 flex-shrink-0 w-28 pt-0.5">
                {formatEventTime(event.timestamp)}
              </span>
              <span className="text-xs font-semibold uppercase px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 flex-shrink-0">
                {t(`types.${event.type}` as `types.${IncidentType}`)}
              </span>
              <span className="text-xs text-gray-600 min-w-0">
                {stripUnsubscribeSuffix(event.description)}
              </span>
            </div>
          ))}
        </div>
      )}
      {incident.type === "deviation" && incident.affectedStations.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {incident.affectedStations.map((stationId) => (
            <span
              key={stationId}
              className="text-xs bg-blue-100 text-blue-700 px-2 py-0.5 rounded"
            >
              {getStationName(stationId, locale)}
            </span>
          ))}
        </div>
      ) : incident.affectedSections.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {visibleSections.map((sectionId) => (
            <span
              key={sectionId}
              className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded"
            >
              {getSectionLabel(sectionId, locale)}
            </span>
          ))}
          {!expanded && hasMoreSections && (
            <span className="text-xs text-gray-400">
              +{incident.affectedSections.length - 3}
            </span>
          )}
        </div>
      ) : null}
      {!incident.isActive && incident.resolvedAt && (
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {t("duration")}: {formatDuration(incident.startedAt ?? incident.timestamp, incident.resolvedAt)}
        </div>
      )}
    </button>
  );
}

export default function IncidentList({
  incidents,
  showActive = false,
}: IncidentListProps) {
  const t = useTranslations("history");
  const locale = useLocale() as Locale;

  if (incidents.length === 0) {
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

  const formatDate = (date: Date) => {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "America/Toronto",
    }).format(date);
  };

  const formatDuration = (start: Date, end: Date | null) => {
    if (!end) return t("ongoing");
    const diff = end.getTime() - start.getTime();
    const minutes = Math.floor(diff / (1000 * 60));
    const hours = Math.floor(minutes / 60);
    if (hours > 0) return `${hours}h ${minutes % 60}min`;
    return `${minutes}min`;
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden animate-slide-up">
      <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
        <h3 className="font-semibold text-gray-900">
          {showActive ? t("activeTitle") : t("title")}
        </h3>
      </div>
      <div className="divide-y divide-gray-100">
        {incidents.map((incident) => (
          <IncidentRow
            key={incident.id}
            incident={incident}
            showActive={showActive}
            formatDate={formatDate}
            formatDuration={formatDuration}
            locale={locale}
          />
        ))}
      </div>
    </div>
  );
}
