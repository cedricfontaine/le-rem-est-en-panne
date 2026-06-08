"use client";

import { useTranslations, useLocale } from "next-intl";
import type { GlobalStatus } from "@/lib/types";

interface StatusBannerProps {
  status: GlobalStatus;
  lastUpdate: Date;
  resumptionTime?: string | null;
}

const STATUS_CONFIG = {
  panne: {
    text: "yes",
    description: "down",
    bgClass: "bg-red-600",
    icon: "✕",
    pulseClass: "animate-pulse-slow",
  },
  perturbation: {
    text: "disrupted",
    description: "disruption",
    bgClass: "bg-amber-500",
    icon: "!",
    pulseClass: "",
  },
  maintenance: {
    text: "maintenance",
    description: "maintenanceActive",
    bgClass: "bg-blue-600",
    icon: "⚙",
    pulseClass: "",
  },
  ok: {
    text: "no",
    description: "ok",
    bgClass: "bg-emerald-600",
    icon: "✓",
    pulseClass: "",
  },
  manyReports: {
    text: "maybe",
    description: "manyReports",
    bgClass: "bg-amber-400",
    icon: "!",
    pulseClass: "",
  },
};

export default function StatusBanner({ status, lastUpdate, resumptionTime }: StatusBannerProps) {
  const t = useTranslations("status");
  const locale = useLocale();
  const intlLocale = locale === "fr" ? "fr-CA" : "en-CA";
  const config = STATUS_CONFIG[status];

  const formatTime = (date: Date) => {
    const now = new Date();
    const TZ = "America/Toronto";
    const toDay = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
    const isToday = toDay(date) === toDay(now);

    return new Intl.DateTimeFormat(intlLocale, {
      ...(isToday ? {} : { month: "short", day: "numeric" }),
      hour: "2-digit",
      minute: "2-digit",
      timeZone: TZ,
    }).format(date);
  };

  // Choose the right label based on status
  const getTimeLabel = () => {
    switch (status) {
      case "panne":
      case "perturbation":
        return t("since");
      case "maintenance":
        return t("started");
      case "manyReports":
        return t("lastUpdate");
      default:
        return t("lastUpdate");
    }
  };

  return (
    <div className="animate-slide-up">
      {/* Main Status Card */}
      <div
        aria-live={status === "panne" ? "assertive" : "polite"}
        aria-atomic="true"
        className={`
          ${config.bgClass}
          ${config.pulseClass}
          rounded-2xl
          overflow-hidden
          shadow-xl
        `}
      >
        <div className="px-4 py-6 sm:px-6 sm:py-8 md:px-10 md:py-12 text-center text-white">
          {/* Status Icon */}
          <div className="flex justify-center mb-4 sm:mb-6">
            <div
              aria-hidden="true"
              className="
                bg-white/15
                border border-white/20
                w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24
                rounded-full
                flex items-center justify-center
                text-3xl sm:text-4xl md:text-5xl
                font-bold
                pointer-events-none
              "
            >
              {config.icon}
            </div>
          </div>

          <p className="text-xl md:text-2xl font-medium opacity-90 mb-6">
            {t(config.description)}
          </p>

          {/* Last Update */}
          <div className="inline-flex items-center gap-2 bg-white/10 backdrop-blur-sm rounded-full px-4 py-2 text-sm">
            <span className="w-2 h-2 bg-white rounded-full animate-pulse"></span>
            {getTimeLabel()} : {formatTime(lastUpdate)}
          </div>

          {/* Expected Resumption */}
          {resumptionTime && (status === "panne" || status === "perturbation") && (
            <div className="mt-3 inline-flex items-center gap-2 bg-white/15 backdrop-blur-sm rounded-full px-4 py-2 text-sm font-medium">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              {t("resumptionTime")} : {resumptionTime}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
