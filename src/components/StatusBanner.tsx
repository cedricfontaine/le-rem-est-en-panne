"use client";

import { useTranslations } from "next-intl";
import type { GlobalStatus } from "@/lib/types";

interface StatusBannerProps {
  status: GlobalStatus;
  lastUpdate: Date;
}

const STATUS_CONFIG = {
  panne: {
    text: "yes",
    description: "down",
    bgClass: "bg-red-600",
    iconBg: "bg-red-700",
    icon: "✕",
    pulseClass: "animate-pulse-slow",
  },
  perturbation: {
    text: "disrupted",
    description: "disruption",
    bgClass: "bg-amber-500",
    iconBg: "bg-amber-600",
    icon: "!",
    pulseClass: "",
  },
  maintenance: {
    text: "maintenance",
    description: "maintenanceActive",
    bgClass: "bg-blue-600",
    iconBg: "bg-blue-700",
    icon: "⚙",
    pulseClass: "",
  },
  ok: {
    text: "no",
    description: "ok",
    bgClass: "bg-emerald-600",
    iconBg: "bg-emerald-700",
    icon: "✓",
    pulseClass: "",
  },
  manyReports: {
    text: "maybe",
    description: "manyReports",
    bgClass: "bg-amber-400",
    iconBg: "bg-amber-500",
    icon: "!",
    pulseClass: "",
  },
};

export default function StatusBanner({ status, lastUpdate }: StatusBannerProps) {
  const t = useTranslations("status");
  const config = STATUS_CONFIG[status];

  const formatTime = (date: Date) => {
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    
    if (isToday) {
      return new Intl.DateTimeFormat("fr-CA", {
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
    } else {
      return new Intl.DateTimeFormat("fr-CA", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
    }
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
              className={`
                ${config.iconBg}
                w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24
                rounded-full
                flex items-center justify-center
                text-3xl sm:text-4xl md:text-5xl
                font-bold
                shadow-lg
              `}
            >
              {config.icon}
            </div>
          </div>

          {/* Status Text */}
          <h1 className={`
            font-black tracking-tight mb-4
            ${status === "maintenance" 
              ? "text-3xl sm:text-4xl md:text-6xl lg:text-7xl" 
              : "text-5xl sm:text-6xl md:text-8xl lg:text-9xl"}
          `}>
            {t(config.text)}
          </h1>

          <p className="text-xl md:text-2xl font-medium opacity-90 mb-6">
            {t(config.description)}
          </p>

          {/* Last Update */}
          <div className="inline-flex items-center gap-2 bg-white/10 backdrop-blur-sm rounded-full px-4 py-2 text-sm">
            <span className="w-2 h-2 bg-white rounded-full animate-pulse"></span>
            {getTimeLabel()} : {formatTime(lastUpdate)}
          </div>
        </div>
      </div>
    </div>
  );
}
