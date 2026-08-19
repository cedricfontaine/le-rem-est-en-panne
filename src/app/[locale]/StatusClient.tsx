"use client";

import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import StatusBanner from "@/components/StatusBanner";
import MaintenanceAlert from "@/components/MaintenanceAlert";
import SectionsList from "@/components/SectionsList";
import IncidentList from "@/components/IncidentList";
import HistoryTimeline from "@/components/HistoryTimeline";
import ReportButton from "@/components/ReportButton";
import UserReportsCount from "@/components/UserReportsCount";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import type { StatusResponse, GlobalStatus, Locale } from "@/lib/types";

const REFRESH_INTERVAL = 30000; // 30 seconds

function parseDates(json: StatusResponse): StatusResponse {
  json.status.lastUpdate = new Date(json.status.lastUpdate);
  json.activeIncidents = json.activeIncidents.map((i) => ({
    ...i,
    timestamp: new Date(i.timestamp),
    resolvedAt: i.resolvedAt ? new Date(i.resolvedAt) : null,
  }));
  json.activeMaintenances = json.activeMaintenances.map((m) => ({
    ...m,
    startDate: new Date(m.startDate),
    endDate: new Date(m.endDate),
    createdAt: new Date(m.createdAt),
  }));
  json.recentHistory = json.recentHistory.map((i) => ({
    ...i,
    timestamp: new Date(i.timestamp),
    resolvedAt: i.resolvedAt ? new Date(i.resolvedAt) : null,
    startedAt: i.startedAt ? new Date(i.startedAt) : null,
    chainEvents: i.chainEvents?.map((e) => ({
      ...e,
      timestamp: new Date(e.timestamp),
    })),
  }));
  return json;
}

interface Props {
  initialData: StatusResponse | null;
}

export default function StatusClient({ initialData }: Props) {
  const t = useTranslations();
  const locale = useLocale();
  const [data, setData] = useState<StatusResponse | null>(() =>
    initialData ? parseDates({ ...initialData } as StatusResponse) : null
  );
  const [isLoading, setIsLoading] = useState(initialData === null);
  const [error, setError] = useState<string | null>(null);
  const [isAndroidApp, setIsAndroidApp] = useState(false);

  useEffect(() => {
    setIsAndroidApp(/REM-Status-Android/i.test(navigator.userAgent));
  }, []);

  const fetchStatus = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch("/api/status");
      if (!response.ok) {
        throw new Error("Failed to fetch status");
      }
      const json: StatusResponse = await response.json();
      setData(parseDates(json));
      setError(null);
    } catch (err) {
      console.error("Error fetching status:", err);
      setError(t("status.loadError"));
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (initialData === null) {
      fetchStatus();
    }
    const interval = setInterval(fetchStatus, REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, [fetchStatus, initialData]);

  const handleReportSubmitted = () => {
    setTimeout(fetchStatus, 1000);
  };

  const defaultStatus: GlobalStatus = "ok";
  const status = data?.status.globalStatus || defaultStatus;

  useEffect(() => {
    const titles: Record<GlobalStatus, string> = {
      panne: t("status.pageTitle.panne"),
      perturbation: t("status.pageTitle.perturbation"),
      maintenance: t("status.pageTitle.maintenance"),
      manyReports: t("status.pageTitle.manyReports"),
      ok: t("status.pageTitle.ok"),
    };
    document.title = data ? titles[status] : t("status.pageTitle.default");
  }, [data, status, t]);

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-3xl mx-auto px-4">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-emerald-600 rounded-lg flex items-center justify-center">
                <span className="text-white font-bold text-lg">R</span>
              </div>
              <div>
                <h1 className="font-bold text-gray-900 text-lg leading-tight">
                  REM Status
                </h1>
                <p className="text-xs text-gray-500 hidden sm:block">
                  le-rem-est-en-panne.ca
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {isAndroidApp && (
                <Link
                  href={`/${locale}/notifications`}
                  className="p-2 text-gray-500 hover:text-gray-700 rounded-lg hover:bg-gray-100"
                  aria-label={t("notifications.headerLink")}
                >
                  🔔
                </Link>
              )}
              <LanguageSwitcher />
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        {/* Status Banner */}
        {isLoading ? (
          <div className="bg-gray-200 rounded-2xl p-12 animate-pulse">
            <div className="h-24 bg-gray-300 rounded-xl mb-4"></div>
            <div className="h-6 bg-gray-300 rounded w-1/2 mx-auto"></div>
          </div>
        ) : error && !data ? (
          <div className="bg-red-50 border border-red-200 rounded-2xl p-8 text-center">
            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <span className="text-3xl">⚠️</span>
            </div>
            <p className="text-red-800 font-medium mb-4">{error}</p>
            <button
              onClick={() => {
                setIsLoading(true);
                fetchStatus();
              }}
              className="text-red-600 hover:text-red-800 underline font-medium"
            >
              {t("status.retry")}
            </button>
          </div>
        ) : (
          <>
            <StatusBanner
              status={status}
              lastUpdate={data?.status.lastUpdate || new Date()}
              resumptionTime={data?.activeIncidents[0]?.resumptionTime}
            />
            {error && data && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-center justify-between gap-3 text-sm">
                <span className="text-amber-800">⚠ {t("status.refreshError")}</span>
                <button
                  onClick={fetchStatus}
                  className="text-amber-600 hover:text-amber-800 underline font-medium shrink-0"
                >
                  {t("status.retry")}
                </button>
              </div>
            )}
            {/* User Reports - shown right under status if >= 5 reports */}
            {data && (
              <UserReportsCount
                count={data.userReportsCount}
                rawCount={data.userReportsRawCount}
                byType={data.userReportsByType}
                overview={data.userReportsOverview}
                socialReportsCount={data.socialReportsCount}
                locale={locale as Locale}
              />
            )}
          </>
        )}

        {/* Report Button */}
        <ReportButton onReportSubmitted={handleReportSubmitted} />

        {/* Affected Sections - only when there is an active incident or maintenance */}
        {data &&
          (data.status.hasActiveIncident || data.status.hasActiveMaintenance) &&
          data.status.affectedSections.length > 0 && (
            <SectionsList
              affectedSections={data.status.affectedSections}
              sectionSeverity={data.status.sectionSeverity}
            />
          )}

        {/* Maintenance Alerts */}
        {data && data.activeMaintenances.length > 0 && (
          <MaintenanceAlert maintenances={data.activeMaintenances} />
        )}

        {/* Active Incidents */}
        {data && data.activeIncidents.length > 0 && (
          <IncidentList incidents={data.activeIncidents} showActive={true} />
        )}

        {/* 7 days history: community report peaks + incidents, chronological (newest first) */}
        {data && (data.reportsByHour?.length ?? 0) + data.recentHistory.length > 0 && (
          <HistoryTimeline
            reportsByHour={data.reportsByHour ?? []}
            recentHistory={data.recentHistory}
            locale={locale as Locale}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-gray-200 mt-12">
        <div className="max-w-3xl mx-auto px-4 py-8">
          <div className="text-center text-sm text-gray-500 space-y-2">
            <p>{t("footer.disclaimer")}</p>
            <p>{t("footer.seo")}</p>
            <p>{t("footer.data")}</p>
            <p>{t("footer.community")}</p>
            <p>{t("footer.cta")}</p>
            <p className="pt-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-1">
              <Link
                href={`/${locale}/contact`}
                className="text-emerald-600 hover:text-emerald-800 font-medium"
              >
                {t("footer.contact")}
              </Link>
              <Link
                href={`/${locale}/privacy`}
                className="text-emerald-600 hover:text-emerald-800 font-medium"
              >
                {t("footer.privacy")}
              </Link>
              <Link
                href={`/${locale}/stats`}
                className="text-emerald-600 hover:text-emerald-800 font-medium"
              >
                {t("footer.stats")}
              </Link>
              <a
                href="https://rem.info"
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-600 hover:text-emerald-800 font-medium"
              >
                rem.info →
              </a>
              <a
                href="https://www.foodpilot.ai"
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-600 hover:text-emerald-800 font-medium"
              >
                foodpilot.ai →
              </a>
              <a
                href="https://roulezelectrique.club/r/WNXMDMVH?lang=fr"
                target="_blank"
                rel="noopener noreferrer"
                className="text-emerald-600 hover:text-emerald-800 font-medium"
              >
                {t("footer.evCarbonCredit")} →
              </a>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
