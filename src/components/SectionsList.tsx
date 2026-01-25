"use client";

import { useTranslations, useLocale } from "next-intl";
import type { Locale } from "@/lib/types";
import { getSectionLabel, getBranchName, getSectionById, sortSectionsByOrder } from "@/lib/stations";

interface SectionsListProps {
  affectedSections: string[];
}

export default function SectionsList({ affectedSections }: SectionsListProps) {
  const t = useTranslations("sections");
  const locale = useLocale() as Locale;

  // Group sections by branch
  const sectionsByBranch: Record<string, string[]> = {};
  for (const sectionId of affectedSections) {
    const section = getSectionById(sectionId);
    if (section) {
      if (!sectionsByBranch[section.branch]) {
        sectionsByBranch[section.branch] = [];
      }
      sectionsByBranch[section.branch].push(sectionId);
    }
  }

  // Ne rien afficher si aucune section valide
  if (Object.keys(sectionsByBranch).length === 0) {
    return null;
  }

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
        {Object.entries(sectionsByBranch).map(([branch, sections]) => (
          <div key={branch}>
            <h4 className="text-sm font-medium text-gray-500 mb-2 uppercase tracking-wide">
              {getBranchName(branch, locale)}
            </h4>
            <div className="flex flex-wrap gap-2">
              {sortSectionsByOrder(sections).map((sectionId) => (
                <span
                  key={sectionId}
                  className="inline-flex items-center gap-1.5 bg-red-100 text-red-800 px-3 py-1.5 rounded-lg text-sm font-medium"
                >
                  <span className="w-1.5 h-1.5 bg-red-500 rounded-full"></span>
                  {getSectionLabel(sectionId, locale)}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
