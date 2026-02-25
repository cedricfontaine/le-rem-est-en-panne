"use client";

import { useTranslations } from "next-intl";
import { getStationName } from "@/lib/stations";
import type { Locale, UserReportsOverview } from "@/lib/types";

interface ReportsByType {
  panne: number;
  retard: number;
  autre: number;
  portes: number;
}

interface UserReportsCountProps {
  count: number; // Weighted count (for display)
  rawCount?: number; // Raw count (for threshold decision)
  byType?: ReportsByType;
  overview?: UserReportsOverview; // Grouped by station and type
  socialReportsCount?: number; // Reports with source=facebook or agora in last hour
  locale?: Locale;
}

export default function UserReportsCount({ 
  count, 
  rawCount, 
  byType, 
  overview,
  socialReportsCount = 0,
  locale = "fr"
}: UserReportsCountProps) {
  const t = useTranslations("community");

  // Use raw count for threshold decision, but display weighted count
  const thresholdCount = rawCount !== undefined ? rawCount : count;
  
  // Only show if at least 5 reports (based on raw count)
  if (thresholdCount < 5) {
    return null;
  }

  // Build overview summary
  const overviewItems: Array<{ station: string; type: string; count: number }> = [];
  if (overview) {
    for (const [stationId, types] of Object.entries(overview)) {
      const stationName = stationId === "general" 
        ? t("general")
        : getStationName(stationId, locale);
      
      for (const [type, typeCount] of Object.entries(types)) {
        if (typeCount > 0) {
          const typeLabels: Record<string, string> = {
            panne: t("panne"),
            retard: t("retard"),
            autre: t("autre"),
            portes: t("portes"),
          };
          overviewItems.push({
            station: stationName,
            type: typeLabels[type] || type,
            count: typeCount,
          });
        }
      }
    }
  }

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 animate-slide-up">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center flex-shrink-0">
            <span className="text-xl">👥</span>
          </div>
          <div>
            <p className="font-semibold text-amber-900">
              {rawCount !== undefined ? rawCount : count} {t("reports")}
            </p>
            <p className="text-xs text-amber-700">
              {t("lastHour")}
              {socialReportsCount > 0 && (
                <span className="block mt-0.5 text-amber-600">
                  {t("socialReportsCount", { count: socialReportsCount })}
                </span>
              )}
            </p>
          </div>
        </div>
        
        {byType && (byType.panne > 0 || byType.retard > 0 || byType.portes > 0) && (
          <div className="flex gap-2 flex-wrap">
            {byType.panne > 0 && (
              <span className="inline-flex items-center gap-1 bg-red-100 text-red-800 text-xs font-medium px-2 py-1 rounded-full">
                🚫 {byType.panne}
              </span>
            )}
            {byType.retard > 0 && (
              <span className="inline-flex items-center gap-1 bg-orange-100 text-orange-800 text-xs font-medium px-2 py-1 rounded-full">
                ⏱️ {byType.retard}
              </span>
            )}
            {byType.portes > 0 && (
              <span className="inline-flex items-center gap-1 bg-sky-100 text-sky-800 text-xs font-medium px-2 py-1 rounded-full">
                🚪 {byType.portes}
              </span>
            )}
          </div>
        )}
      </div>
      
      {/* Overview by station and type */}
      {overviewItems.length > 0 && (
        <div className="mt-3 pt-3 border-t border-amber-200">
          <p className="text-xs font-medium text-amber-800 mb-2">{t("details")}:</p>
          <div className="flex flex-wrap gap-2">
            {overviewItems.map((item, idx) => (
              <span
                key={idx}
                className="inline-flex items-center gap-1 bg-white/60 text-amber-900 text-xs font-medium px-2 py-1 rounded"
              >
                {item.station}: {item.count}x {item.type}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
