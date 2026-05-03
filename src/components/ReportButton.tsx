"use client";

import { useState } from "react";
import { useTranslations, useLocale } from "next-intl";
import type { ReportType, ReportResponse, Locale, Line } from "@/lib/types";
import { activeStations, activeLines } from "@/lib/stations";

interface ReportButtonProps {
  onReportSubmitted?: () => void;
}

type Step = "closed" | "selectType" | "selectLine" | "selectStation" | "inputNote";

export default function ReportButton({ onReportSubmitted }: ReportButtonProps) {
  const t = useTranslations("report");
  const locale = useLocale() as Locale;
  const [step, setStep] = useState<Step>("closed");
  const [selectedType, setSelectedType] = useState<ReportType | null>(null);
  const [selectedLine, setSelectedLine] = useState<Line | null>(null);
  const [noteText, setNoteText] = useState("");
  const [noteStation, setNoteStation] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const reportTypes: { value: ReportType; label: string; icon: string }[] = [
    { value: "panne", label: t("types.panne"), icon: "🚫" },
    { value: "retard", label: t("types.retard"), icon: "⏱️" },
    { value: "portes", label: t("types.portes"), icon: "🚪" },
    { value: "autre", label: t("types.autre"), icon: "❓" },
  ];

  const availableLines = activeLines();
  const allActiveStations = activeStations();

  // Direction Brossard = heading toward Brossard, so show far end first (descending order).
  // All other directions = heading away from Brossard, ascending order makes sense.
  const stationsForLine = [...allActiveStations].sort((a, b) =>
    selectedLine === "a1" ? b.order - a.order : a.order - b.order
  );

  const stationsForNote = stationsForLine;

  const handleTypeSelect = (type: ReportType) => {
    setSelectedType(type);
    if (type === "autre") {
      setStep("inputNote");
    } else {
      setStep("selectLine");
    }
  };

  const handleLineSelect = (line: Line) => {
    setSelectedLine(line);
    setStep("selectStation");
  };

  const submitReport = async (type: ReportType, stationId: string | null, note?: string) => {
    setIsLoading(true);
    setMessage(null);

    try {
      const response = await fetch("/api/report", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ type, stationId, ...(note && { note }) }),
      });

      const data: ReportResponse = await response.json();

      if (data.success) {
        setMessage({ type: "success", text: t("thanks") });
        setStep("closed");
        setSelectedType(null);
        setSelectedLine(null);
        setNoteText("");
        setNoteStation("");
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

  const handleStationSelect = (stationId: string | null) => {
    if (selectedType) {
      submitReport(selectedType, stationId);
    }
  };

  const handleCancel = () => {
    setStep("closed");
    setSelectedType(null);
    setSelectedLine(null);
    setNoteText("");
    setNoteStation("");
  };

  const handleBack = () => {
    if (step === "selectStation") {
      setStep("selectLine");
      setSelectedLine(null);
    } else if (step === "selectLine" || step === "inputNote") {
      setStep("selectType");
    } else {
      setStep("selectType");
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

      {step === "closed" && (
        <button
          onClick={() => setStep("selectType")}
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
      )}

      {step === "selectType" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
            <h4 className="font-semibold text-gray-900">{t("selectType")}</h4>
          </div>
          <div className="p-4 space-y-2">
            {reportTypes.map((type) => (
              <button
                key={type.value}
                onClick={() => handleTypeSelect(type.value)}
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
              onClick={handleCancel}
              className="w-full text-gray-500 hover:text-gray-700 text-sm py-2 transition-colors"
            >
              ← {t("cancel")}
            </button>
          </div>
        </div>
      )}

      {step === "selectLine" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
            <h4 className="font-semibold text-gray-900">{t("selectDirection")}</h4>
            <p className="text-sm text-gray-500 mt-1">
              {selectedType ? t(`types.${selectedType}`) : ""}
            </p>
          </div>
          <div className="p-4 space-y-2">
            {availableLines.map((line) => (
              <button
                key={line.id}
                onClick={() => handleLineSelect(line.id)}
                disabled={isLoading}
                className="
                  w-full
                  flex items-center justify-between gap-3
                  bg-gray-50
                  hover:bg-emerald-50 hover:text-emerald-800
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
                <span className="flex items-center gap-3">
                  <span className="w-2 h-2 bg-emerald-500 rounded-full"></span>
                  {line.name[locale]}
                </span>
                <span className="text-gray-300 text-lg leading-none">›</span>
              </button>
            ))}
          </div>
          <div className="px-4 pb-4 border-t border-gray-100 pt-3">
            <button
              onClick={handleBack}
              className="w-full text-gray-500 hover:text-gray-700 text-sm py-2 transition-colors"
            >
              ← {t("back")}
            </button>
          </div>
        </div>
      )}

      {step === "selectStation" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
            <h4 className="font-semibold text-gray-900">{t("selectStation")}</h4>
            <p className="text-sm text-gray-500 mt-1">
              {selectedType ? t(`types.${selectedType}`) : ""}
              {selectedLine ? ` · ${t(`directions.${selectedLine}`)}` : ""}
            </p>
          </div>
          <div className="p-4 max-h-64 overflow-y-auto space-y-1">
            <button
              onClick={() => handleStationSelect(null)}
              disabled={isLoading}
              className="
                w-full
                flex items-center justify-between gap-3
                bg-amber-50
                hover:bg-amber-100
                disabled:opacity-50
                disabled:cursor-not-allowed
                text-amber-800
                py-3
                px-4
                rounded-lg
                transition-colors
                text-left
                font-medium
                text-sm
                mb-2
                cursor-pointer
              "
            >
              <span className="flex items-center gap-3">
                <span>🚇</span>
                {t("noStation")}
              </span>
              <span className="text-amber-500 text-lg leading-none">›</span>
            </button>

            <div className="border-t border-gray-100 pt-2">
              {stationsForLine.map((station) => (
                <button
                  key={station.id}
                  onClick={() => handleStationSelect(station.id)}
                  disabled={isLoading}
                  className="
                    w-full
                    flex items-center justify-between gap-2
                    hover:bg-blue-50
                    hover:text-blue-700
                    disabled:opacity-50
                    disabled:cursor-not-allowed
                    text-gray-700
                    py-2.5
                    px-4
                    rounded-lg
                    transition-colors
                    text-left
                    text-sm
                    cursor-pointer
                  "
                >
                  <span className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full flex-shrink-0"></span>
                    {station.name[locale]}
                  </span>
                  <span className="text-gray-300 text-lg leading-none">›</span>
                </button>
              ))}
            </div>
          </div>
          <div className="px-4 pb-4 border-t border-gray-100 pt-3">
            <button
              onClick={handleBack}
              className="w-full text-gray-500 hover:text-gray-700 text-sm py-2 transition-colors"
            >
              ← {t("back")}
            </button>
          </div>
        </div>
      )}

      {step === "inputNote" && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="bg-gray-50 px-5 py-3 border-b border-gray-100">
            <h4 className="font-semibold text-gray-900">{t("types.autre")}</h4>
            <p className="text-sm text-gray-500 mt-1">{t("inputNote")}</p>
          </div>
          <div className="p-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">
                {t("selectStation")}
              </label>
              <select
                value={noteStation}
                onChange={(e) => setNoteStation(e.target.value)}
                disabled={isLoading}
                className="
                  w-full
                  text-sm
                  text-gray-800
                  bg-gray-50
                  border border-gray-200
                  rounded-lg
                  px-3 py-2.5
                  focus:outline-none focus:ring-2 focus:ring-orange-300 focus:border-transparent
                  disabled:opacity-50
                "
              >
                <option value="">{t("noStation")}</option>
                {stationsForNote.map((station) => (
                  <option key={station.id} value={station.id}>
                    {station.name[locale]}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder={t("notePlaceholder")}
              maxLength={500}
              rows={3}
              disabled={isLoading}
              className="
                w-full
                text-sm
                text-gray-800
                placeholder-gray-400
                bg-gray-50
                border border-gray-200
                rounded-lg
                px-4 py-3
                resize-none
                focus:outline-none focus:ring-2 focus:ring-orange-300 focus:border-transparent
                disabled:opacity-50
              "
            />
            <button
              onClick={() => submitReport("autre", noteStation || null, noteText.trim() || undefined)}
              disabled={isLoading}
              className="
                w-full
                bg-gradient-to-r from-amber-500 to-orange-500
                hover:from-amber-600 hover:to-orange-600
                disabled:opacity-50
                disabled:cursor-not-allowed
                text-white
                font-semibold
                py-3 px-4
                rounded-lg
                transition-all
                text-sm
              "
            >
              {isLoading ? "…" : t("submit")}
            </button>
          </div>
          <div className="px-4 pb-4 border-t border-gray-100 pt-3">
            <button
              onClick={handleBack}
              className="w-full text-gray-500 hover:text-gray-700 text-sm py-2 transition-colors"
            >
              ← {t("back")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
