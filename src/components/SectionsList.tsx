"use client";

import { useTranslations, useLocale } from "next-intl";
import type { IncidentType, Locale } from "@/lib/types";
import { getStationName, getLineName, getSectionById, sortSectionsByOrder } from "@/lib/stations";

interface SectionsListProps {
  affectedSections: string[];
  /** Worst active severity per section id; absent → everything shown as panne. */
  sectionSeverity?: Record<string, IncidentType>;
}

interface Segment {
  fromStation: string;
  toStation: string;
  severity: IncidentType;
}

const SEVERITY_STYLES: Record<string, { badge: string; dot: string }> = {
  panne: { badge: "bg-red-100 text-red-800", dot: "bg-red-500" },
  perturbation: { badge: "bg-amber-100 text-amber-800", dot: "bg-amber-500" },
  deviation: { badge: "bg-blue-100 text-blue-800", dot: "bg-blue-500" },
  maintenance: { badge: "bg-sky-100 text-sky-800", dot: "bg-sky-500" },
};

export default function SectionsList({ affectedSections, sectionSeverity }: SectionsListProps) {
  const t = useTranslations("sections");
  const locale = useLocale() as Locale;

  const severityOf = (sectionId: string): IncidentType =>
    sectionSeverity?.[sectionId] ?? "panne";

  // Group sections by their exact line set. Branch sections (single line) go
  // under their line; shared-trunk sections (a3+a4) go into a single combined
  // group so the trunk is never duplicated under both A3 and A4.
  const sectionsByLineSet: Record<string, string[]> = {};
  for (const sectionId of affectedSections) {
    const section = getSectionById(sectionId);
    if (!section) continue;
    const key = [...section.lines].sort().join("/");
    if (!sectionsByLineSet[key]) sectionsByLineSet[key] = [];
    sectionsByLineSet[key].push(sectionId);
  }

  // Order groups geographically: A1, then the shared trunk, then A3/A4 branches.
  const LINE_ORDER: Record<string, number> = { a1: 1, a3: 2, a4: 3 };
  const groupEntries = Object.entries(sectionsByLineSet).sort(([keyA], [keyB]) => {
    const linesA = keyA.split("/");
    const linesB = keyB.split("/");
    const orderA = Math.min(...linesA.map((l) => LINE_ORDER[l] ?? 99));
    const orderB = Math.min(...linesB.map((l) => LINE_ORDER[l] ?? 99));
    if (orderA !== orderB) return orderA - orderB;
    return linesB.length - linesA.length; // shared trunk before single-line branch
  });

  if (groupEntries.length === 0) {
    return null;
  }

  const groupLabel = (lineKey: string): string => {
    const lineIds = lineKey.split("/");
    if (lineIds.length === 1) return getLineName(lineIds[0], locale);
    return `${lineIds.map((l) => l.toUpperCase()).join(" / ")} — ${t("trunk")}`;
  };

  // Compress contiguous sections sharing the same severity into one segment
  // ("Brossard → Gare Centrale — Interruption de service"), like rem.info.
  const buildSegments = (sectionIds: string[]): Segment[] => {
    const sorted = sortSectionsByOrder([...sectionIds]);
    const segments: Segment[] = [];
    for (const sectionId of sorted) {
      const section = getSectionById(sectionId);
      if (!section) continue;
      const severity = severityOf(sectionId);
      const last = segments[segments.length - 1];
      if (last && last.toStation === section.fromStation && last.severity === severity) {
        last.toStation = section.toStation;
      } else {
        segments.push({
          fromStation: section.fromStation,
          toStation: section.toStation,
          severity,
        });
      }
    }
    return segments;
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-red-100 overflow-hidden animate-slide-up">
      <div className="bg-red-50 px-5 py-3 border-b border-red-100">
        <h3 className="font-semibold text-red-900 flex items-center gap-2">
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
          {t("title")}
        </h3>
      </div>
      <div className="p-5 space-y-4">
        {groupEntries.map(([lineKey, sectionIds]) => (
          <div key={lineKey}>
            <h4 className="text-sm font-medium text-gray-500 mb-2 uppercase tracking-wide">
              {groupLabel(lineKey)}
            </h4>
            <div className="space-y-1.5">
              {buildSegments(sectionIds).map((segment) => {
                const styles = SEVERITY_STYLES[segment.severity] ?? SEVERITY_STYLES.panne;
                return (
                  <div
                    key={`${segment.fromStation}-${segment.toStation}-${segment.severity}`}
                    className="flex items-center justify-between gap-3"
                  >
                    <span className="text-sm font-medium text-gray-800 flex items-center gap-1.5 min-w-0">
                      <span className={`w-1.5 h-1.5 ${styles.dot} rounded-full flex-shrink-0`}></span>
                      {getStationName(segment.fromStation, locale)}
                      <span className="text-gray-400">→</span>
                      {getStationName(segment.toStation, locale)}
                    </span>
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded flex-shrink-0 ${styles.badge}`}
                    >
                      {t(`severity.${segment.severity}`)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
