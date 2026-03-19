"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useTranslations, useLocale } from "next-intl";
import { stations } from "@/lib/stations";
import type { Locale, NotificationTimeslot } from "@/lib/types";

const ANDROID_APP_UA_MARKER = "REM-Status-Android";

function getDeviceId(): string | null {
  return navigator.userAgent.match(/DeviceId\/([a-f0-9]{16})/)?.[1] ?? null;
}

const REM_MIN = 300;  // 05:00 AM (minutes from midnight)
const REM_MAX = 1500; // 01:00 AM next day

type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Sunday

interface Timeslot {
  id: string;
  days: DayOfWeek[];
  startMinutes: number;
  endMinutes: number;
  boardingStationId: string;
  alightingStationId: string;
}

const DAY_ORDER: DayOfWeek[] = [1, 2, 3, 4, 5, 6, 0]; // Mon → Sun

function minutesToLabel(m: number): string {
  const total = m % 1440;
  const h = Math.floor(total / 60);
  const min = total % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function rangePercent(value: number): number {
  return ((value - REM_MIN) / (REM_MAX - REM_MIN)) * 100;
}

function createTimeslot(): Timeslot {
  return {
    id: crypto.randomUUID(),
    days: [1, 2, 3, 4, 5], // Mon–Fri
    startMinutes: 450,       // 07:30
    endMinutes: 540,          // 09:00
    boardingStationId: stations[0]?.id ?? "",
    alightingStationId: stations[4]?.id ?? stations[0]?.id ?? "",
  };
}

// ─── DualRangeSlider ─────────────────────────────────────────────────────────

function DualRangeSlider({
  start,
  end,
  onChangeStart,
  onChangeEnd,
}: {
  start: number;
  end: number;
  onChangeStart: (_v: number) => void;
  onChangeEnd: (_v: number) => void;
}) {
  const sPct = rangePercent(start);
  const ePct = rangePercent(end);
  const trackRef = useRef<HTMLDivElement>(null);
  // Which thumb is dominant (on top) — determined at pointer-down time
  const [dominant, setDominant] = useState<"start" | "end">("end");

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const pct = (e.clientX - rect.left) / rect.width;
    const value = REM_MIN + pct * (REM_MAX - REM_MIN);
    const distToStart = Math.abs(value - start);
    const distToEnd = Math.abs(value - end);
    setDominant(distToStart <= distToEnd ? "start" : "end");
  };

  return (
    <div>
      <div className="flex justify-between text-sm font-semibold text-gray-800 mb-3">
        <span>{minutesToLabel(start)}</span>
        <span>{minutesToLabel(end)}</span>
      </div>
      <div
        ref={trackRef}
        className="relative h-6"
        onPointerDown={handlePointerDown}
      >
        {/* Track background */}
        <div className="absolute top-1/2 -translate-y-1/2 left-0 right-0 h-2 rounded-full bg-gray-200 pointer-events-none" />
        {/* Active range */}
        <div
          className="absolute top-1/2 -translate-y-1/2 h-2 rounded-full bg-emerald-500 pointer-events-none"
          style={{ left: `${sPct}%`, right: `${100 - ePct}%` }}
        />
        {/* Start thumb */}
        <div
          className="absolute top-1/2 -translate-y-1/2 w-5 h-5 bg-white border-2 border-emerald-600 rounded-full shadow-sm pointer-events-none"
          style={{ left: `calc(${sPct}% - 10px)` }}
        />
        {/* End thumb */}
        <div
          className="absolute top-1/2 -translate-y-1/2 w-5 h-5 bg-white border-2 border-emerald-600 rounded-full shadow-sm pointer-events-none"
          style={{ left: `calc(${ePct}% - 10px)` }}
        />
        {/* Start input (invisible, covers full width) */}
        <input
          type="range"
          min={REM_MIN}
          max={REM_MAX}
          step={5}
          value={start}
          onChange={(ev) => {
            const v = +ev.target.value;
            if (v < end - 15) onChangeStart(v);
          }}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          style={{ zIndex: dominant === "start" ? 5 : 3 }}
        />
        {/* End input (invisible, covers full width) */}
        <input
          type="range"
          min={REM_MIN}
          max={REM_MAX}
          step={5}
          value={end}
          onChange={(ev) => {
            const v = +ev.target.value;
            if (v > start + 15) onChangeEnd(v);
          }}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          style={{ zIndex: dominant === "end" ? 5 : 3 }}
        />
      </div>
    </div>
  );
}

// ─── TimeslotCard ─────────────────────────────────────────────────────────────

function TimeslotCard({
  slot,
  onRemove,
  onToggleDay,
  onChangeStart,
  onChangeEnd,
  onChangeBoardingStation,
  onChangeAlightingStation,
}: {
  slot: Timeslot;
  onRemove: () => void;
  onToggleDay: (_day: DayOfWeek) => void;
  onChangeStart: (_v: number) => void;
  onChangeEnd: (_v: number) => void;
  onChangeBoardingStation: (_v: string) => void;
  onChangeAlightingStation: (_v: string) => void;
}) {
  const t = useTranslations("notifications");
  const locale = useLocale() as Locale;

  const dayLabels: Record<DayOfWeek, string> = {
    0: t("days.0"),
    1: t("days.1"),
    2: t("days.2"),
    3: t("days.3"),
    4: t("days.4"),
    5: t("days.5"),
    6: t("days.6"),
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 space-y-4">
      {/* Day toggles */}
      <div>
        <p className="text-xs text-gray-500 font-medium mb-2">{t("days.label")}</p>
        <div className="flex gap-1.5">
          {DAY_ORDER.map((day) => (
            <button
              key={day}
              onClick={() => onToggleDay(day)}
              className={`flex-1 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                slot.days.includes(day)
                  ? "bg-emerald-600 text-white"
                  : "bg-gray-100 text-gray-500 hover:bg-gray-200"
              }`}
            >
              {dayLabels[day]}
            </button>
          ))}
        </div>
      </div>

      {/* Time range slider */}
      <DualRangeSlider
        start={slot.startMinutes}
        end={slot.endMinutes}
        onChangeStart={onChangeStart}
        onChangeEnd={onChangeEnd}
      />

      {/* Station selects */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs text-gray-500 font-medium mb-1">
            {t("boardingStation")}
          </label>
          <select
            value={slot.boardingStationId}
            onChange={(e) => onChangeBoardingStation(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name[locale]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs text-gray-500 font-medium mb-1">
            {t("alightingStation")}
          </label>
          <select
            value={slot.alightingStationId}
            onChange={(e) => onChangeAlightingStation(e.target.value)}
            className="w-full text-sm border border-gray-200 rounded-lg px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name[locale]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Remove */}
      <div className="flex justify-end pt-1">
        <button
          onClick={onRemove}
          className="text-xs text-red-500 hover:text-red-700 font-medium flex items-center gap-1"
        >
          🗑 {t("remove")}
        </button>
      </div>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

type SaveState = "idle" | "loading" | "saved" | "error";

export default function NotificationsPage() {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const router = useRouter();
  const [timeslots, setTimeslots] = useState<Timeslot[]>([]);
  const [checked, setChecked] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");

  useEffect(() => {
    if (!new RegExp(ANDROID_APP_UA_MARKER, "i").test(navigator.userAgent)) {
      router.replace(`/${locale}`);
      return;
    }
    setChecked(true);

    // Load saved timeslots from backend
    const deviceId = getDeviceId();
    if (!deviceId) return;

    fetch(`/api/push/preferences?deviceId=${deviceId}`)
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data?.timeslots?.length > 0) {
          // Re-attach a UI id for each slot
          setTimeslots(
            (data.timeslots as NotificationTimeslot[]).map((s) => ({
              ...s,
              days: s.days as DayOfWeek[],
              id: crypto.randomUUID(),
            }))
          );
        }
      })
      .catch(() => {/* non-critical */});
  }, [locale, router]);

  if (!checked) return null;

  const handleSave = async () => {
    const deviceId = getDeviceId();
    if (!deviceId) return;

    setSaveState("loading");
    try {
      // Strip the UI-only `id` field before sending to the backend
      const payload = timeslots.map(({ id: _id, ...rest }) => rest);
      const res = await fetch("/api/push/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, timeslots: payload }),
      });
      setSaveState(res.ok ? "saved" : "error");
    } catch {
      setSaveState("error");
    }
  };

  const addTimeslot = () =>
    setTimeslots((prev) => [...prev, createTimeslot()]);

  const removeTimeslot = (id: string) => {
    setTimeslots((prev) => prev.filter((s) => s.id !== id));
    setSaveState("idle");
  };

  const updateTimeslot = (id: string, updates: Partial<Timeslot>) => {
    setTimeslots((prev) =>
      prev.map((s) => (s.id === id ? { ...s, ...updates } : s))
    );
    setSaveState("idle");
  };

  const toggleDay = (id: string, day: DayOfWeek) =>
    setTimeslots((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s;
        const days = s.days.includes(day)
          ? s.days.filter((d) => d !== day)
          : [...s.days, day];
        return { ...s, days };
      })
    );

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 sticky top-0 z-50">
        <div className="max-w-3xl mx-auto px-4">
          <div className="flex items-center justify-between h-14">
            <Link
              href={`/${locale}`}
              className="text-sm text-gray-500 hover:text-gray-700 font-medium"
            >
              ← {t("backToStatus")}
            </Link>
            <h1 className="font-semibold text-gray-900 text-base">
              {t("title")}
            </h1>
            <div className="w-20" />
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-4">
        <p className="text-sm text-gray-500">{t("subtitle")}</p>

        {/* Empty state */}
        {timeslots.length === 0 && (
          <p className="text-center py-10 text-gray-400 text-sm">
            {t("empty")}
          </p>
        )}

        {/* Timeslot cards */}
        {timeslots.map((slot) => (
          <TimeslotCard
            key={slot.id}
            slot={slot}
            onRemove={() => removeTimeslot(slot.id)}
            onToggleDay={(day) => toggleDay(slot.id, day)}
            onChangeStart={(v) => updateTimeslot(slot.id, { startMinutes: v })}
            onChangeEnd={(v) => updateTimeslot(slot.id, { endMinutes: v })}
            onChangeBoardingStation={(v) =>
              updateTimeslot(slot.id, { boardingStationId: v })
            }
            onChangeAlightingStation={(v) =>
              updateTimeslot(slot.id, { alightingStationId: v })
            }
          />
        ))}

        {/* Add timeslot button */}
        <button
          onClick={addTimeslot}
          className="w-full flex items-center justify-center gap-2 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-medium text-sm transition-colors"
        >
          <span className="text-lg leading-none">+</span>
          {t("addTimeslot")}
        </button>

        {/* Save button */}
        {timeslots.length > 0 && (
          <div className="pt-2">
            <button
              onClick={handleSave}
              disabled={saveState === "loading"}
              className={`w-full py-3 px-4 rounded-xl font-medium text-sm transition-colors ${
                saveState === "loading"
                  ? "bg-emerald-600 text-white opacity-60 cursor-not-allowed"
                  : saveState === "saved"
                  ? "bg-emerald-700 text-white"
                  : saveState === "error"
                  ? "bg-red-600 text-white"
                  : "bg-emerald-600 hover:bg-emerald-700 text-white"
              }`}
            >
              {saveState === "loading"
                ? t("saving")
                : saveState === "saved"
                ? t("saved")
                : saveState === "error"
                ? t("saveError")
                : t("save")}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
