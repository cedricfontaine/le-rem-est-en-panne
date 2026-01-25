"use client";

import { useTranslations } from "next-intl";
import { useLocale } from "next-intl";
import type { Maintenance, Locale } from "@/lib/types";
import { getSectionLabel, sortSectionsByOrder } from "@/lib/stations";

interface MaintenanceAlertProps {
  maintenances: Maintenance[];
}

export default function MaintenanceAlert({ maintenances }: MaintenanceAlertProps) {
  const t = useTranslations("maintenance");
  const locale = useLocale() as Locale;

  if (maintenances.length === 0) {
    return null;
  }

  const formatDate = (date: Date) => {
    return new Intl.DateTimeFormat(locale === "fr" ? "fr-CA" : "en-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  };

  const now = new Date();
  
  // Maintenances en cours
  const ongoingMaintenances = maintenances.filter(
    (m) => m.startDate <= now && m.endDate >= now
  );
  
  // Maintenances à venir aujourd'hui seulement
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  
  const upcomingMaintenances = maintenances.filter(
    (m) => m.startDate > now && m.startDate <= endOfToday
  );

  return (
    <div className="space-y-4 animate-slide-up">
      {ongoingMaintenances.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-blue-100 overflow-hidden">
          <div className="bg-blue-50 px-5 py-3 border-b border-blue-100">
            <h3 className="font-semibold text-blue-900 flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-blue-500 rounded-full animate-pulse"></span>
              {t("ongoing")}
            </h3>
          </div>
          <div className="p-5 space-y-4">
            {ongoingMaintenances.map((maintenance) => (
              <MaintenanceCard
                key={maintenance.id}
                maintenance={maintenance}
                locale={locale}
                formatDate={formatDate}
              />
            ))}
          </div>
        </div>
      )}

      {upcomingMaintenances.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
            <h3 className="font-semibold text-gray-700">
              {t("upcoming")}
            </h3>
          </div>
          <div className="p-5 space-y-4">
            {upcomingMaintenances.map((maintenance) => (
              <MaintenanceCard
                key={maintenance.id}
                maintenance={maintenance}
                locale={locale}
                formatDate={formatDate}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

interface MaintenanceCardProps {
  maintenance: Maintenance;
  locale: Locale;
  formatDate: (date: Date) => string;
}

function MaintenanceCard({ maintenance, locale, formatDate }: MaintenanceCardProps) {
  const t = useTranslations("maintenance");

  return (
    <div className="border-l-4 border-blue-500 pl-4 py-1">
      <h4 className="font-semibold text-gray-900 mb-1">
        {maintenance.title[locale]}
      </h4>
      <p className="text-gray-600 text-sm mb-3">
        {maintenance.description[locale]}
      </p>
      <div className="flex flex-wrap items-center gap-4 text-sm text-gray-500">
        <span className="flex items-center gap-1.5">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          {formatDate(maintenance.startDate)} → {formatDate(maintenance.endDate)}
        </span>
      </div>
      {maintenance.affectedSections.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {sortSectionsByOrder(maintenance.affectedSections).map((sectionId) => (
            <span
              key={sectionId}
              className="text-xs bg-blue-50 text-blue-700 px-2.5 py-1 rounded-full font-medium"
            >
              {getSectionLabel(sectionId, locale)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
