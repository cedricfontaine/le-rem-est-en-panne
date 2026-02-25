"use client";

import { useTranslations, useLocale } from "next-intl";
import type { Incident, Locale } from "@/lib/types";
import { getSectionLabel } from "@/lib/stations";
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
  showActive = false,
  formatDate,
  formatDuration,
  locale,
}: {
  incident: Incident;
  showActive?: boolean;
  formatDate: (d: Date) => string;
  formatDuration: (start: Date, end: Date | null) => string;
  locale: Locale;
}) {
  const t = useTranslations("history");
  const config = getTypeConfig(incident.type, incident.isActive);
  return (
    <div className={`${config.bg} p-5 transition-colors`}>
      <div className="flex items-start justify-between gap-4 mb-2">
        <div className="flex items-center gap-2">
          {incident.isActive && (
            <span className={`w-2 h-2 ${config.dot} rounded-full animate-pulse`}></span>
          )}
          <span className={`text-xs font-semibold uppercase px-2 py-0.5 rounded ${config.badge}`}>
            {incident.type}
          </span>
        </div>
        <span className="text-xs text-gray-500">
          {formatDate(incident.timestamp)}
        </span>
      </div>
      <p className="text-gray-800 text-sm mb-3 line-clamp-2">
        {stripUnsubscribeSuffix(incident.description)}
      </p>
      {incident.affectedSections.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mb-3">
          {incident.affectedSections.slice(0, 3).map((sectionId) => (
            <span
              key={sectionId}
              className="text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded"
            >
              {getSectionLabel(sectionId, locale)}
            </span>
          ))}
          {incident.affectedSections.length > 3 && (
            <span className="text-xs text-gray-400">
              +{incident.affectedSections.length - 3}
            </span>
          )}
        </div>
      )}
      {!incident.isActive && incident.resolvedAt && (
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          {t("duration")}: {formatDuration(incident.timestamp, incident.resolvedAt)}
        </div>
      )}
    </div>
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
          {showActive ? "Incidents actifs" : t("title")}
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
