"use client";

import { useTranslations } from "next-intl";

interface ReportsByType {
  panne: number;
  retard: number;
  autre: number;
}

interface UserReportsCountProps {
  count: number; // Weighted count (for display)
  rawCount?: number; // Raw count (for threshold decision)
  byType?: ReportsByType;
}

export default function UserReportsCount({ count, rawCount, byType }: UserReportsCountProps) {
  const t = useTranslations("community");

  // Use raw count for threshold decision, but display weighted count
  const thresholdCount = rawCount !== undefined ? rawCount : count;
  
  // Only show if at least 3 reports (based on raw count)
  if (thresholdCount < 3) {
    return null;
  }

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 animate-slide-up">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center flex-shrink-0">
            <span className="text-xl">👥</span>
          </div>
          <div>
            <p className="font-semibold text-amber-900">
              {count} signalements
            </p>
            <p className="text-xs text-amber-700">dans la dernière heure</p>
          </div>
        </div>
        
        {byType && (byType.panne > 0 || byType.retard > 0) && (
          <div className="flex gap-2">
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
          </div>
        )}
      </div>
    </div>
  );
}
