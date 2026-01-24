"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ReportType, ReportResponse } from "@/lib/types";

interface ReportButtonProps {
  onReportSubmitted?: () => void;
}

export default function ReportButton({ onReportSubmitted }: ReportButtonProps) {
  const t = useTranslations("report");
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const reportTypes: { value: ReportType; label: string; icon: string }[] = [
    { value: "panne", label: t("types.panne"), icon: "🚫" },
    { value: "retard", label: t("types.retard"), icon: "⏱️" },
    { value: "autre", label: t("types.autre"), icon: "❓" },
  ];

  const handleReport = async (type: ReportType) => {
    setIsLoading(true);
    setMessage(null);

    try {
      const response = await fetch("/api/report", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ type }),
      });

      const data: ReportResponse = await response.json();

      if (data.success) {
        setMessage({ type: "success", text: t("thanks") });
        setIsOpen(false);
        onReportSubmitted?.();
      } else {
        setMessage({
          type: "error",
          text: response.status === 429 ? t("alreadyReported") : t("error"),
        });
      }
    } catch {
      setMessage({ type: "error", text: t("error") });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="animate-slide-up">
      {message && (
        <div
          className={`
            mb-4 p-4 rounded-xl text-center font-medium
            ${
              message.type === "success"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                : "bg-red-50 text-red-800 border border-red-200"
            }
          `}
        >
          {message.text}
        </div>
      )}

      {!isOpen ? (
        <button
          onClick={() => setIsOpen(true)}
          className="
            w-full
            bg-gradient-to-r from-amber-500 to-orange-500
            hover:from-amber-600 hover:to-orange-600
            text-white
            font-semibold
            py-4
            px-6
            rounded-xl
            shadow-lg
            hover:shadow-xl
            transition-all
            duration-200
            flex
            items-center
            justify-center
            gap-3
            group
          "
        >
          <span className="text-2xl group-hover:scale-110 transition-transform">⚠️</span>
          {t("button")}
        </button>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
            <h4 className="font-semibold text-gray-900">{t("selectType")}</h4>
          </div>
          <div className="p-4 space-y-2">
            {reportTypes.map((type) => (
              <button
                key={type.value}
                onClick={() => handleReport(type.value)}
                disabled={isLoading}
                className="
                  w-full
                  flex items-center gap-3
                  bg-gray-50
                  hover:bg-gray-100
                  disabled:opacity-50
                  disabled:cursor-not-allowed
                  text-gray-800
                  py-3
                  px-4
                  rounded-lg
                  transition-colors
                  text-left
                  font-medium
                "
              >
                <span className="text-xl">{type.icon}</span>
                {type.label}
              </button>
            ))}
          </div>
          <div className="px-4 pb-4">
            <button
              onClick={() => setIsOpen(false)}
              className="w-full text-gray-500 hover:text-gray-700 text-sm py-2 transition-colors"
            >
              ← Annuler
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
