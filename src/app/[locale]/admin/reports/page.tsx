"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { getStationName } from "@/lib/stations";
import BuildInfo from "@/components/BuildInfo";
import type { Locale } from "@/lib/types";

interface UserReport {
  id: string;
  type: "panne" | "retard" | "autre" | "portes";
  stationId: string | null;
  timestamp: string;
  ipHash: string;
  expiresAt: string | null;
  source?: "web" | "facebook" | "agora";
  messagePreview?: string | null;
  userAgent?: string | null;
}

interface ReportsResponse {
  total: number;
  byType: {
    panne: number;
    retard: number;
    autre: number;
    portes: number;
  };
  reports: UserReport[];
}

interface TrafficStats {
  lastHour: {
    uniqueVisitors: number;
    totalVisits: number;
  };
  last24h: {
    uniqueVisitors: number;
    totalVisits: number;
  };
}

interface NotificationEvent {
  timestamp: string;
  oldStatus: string;
  newStatus: string;
  totalTokens?: number;
  attempted?: number;
  sentCount: number;
  failureCount?: number;
  errorCounts?: Record<string, number>;
  deferred?: boolean;
}

interface NotificationStats {
  registeredTokens: number;
  sentLast24h: number;
  events: NotificationEvent[];
}

type TimelineEventType = "incident" | "notification" | "threshold";

interface TimelineEvent {
  id: string;
  type: TimelineEventType;
  timestamp: string;
  incidentType?: string;
  description?: string;
  affectedSections?: string[];
  isActive?: boolean;
  source?: string;
  resolvedAt?: string;
  resolvedByIncidentId?: string;
  oldStatus?: string;
  newStatus?: string;
  sentCount?: number;
  failureCount?: number;
  attempted?: number;
  deferred?: boolean;
  notifTitle?: string;
  notifBody?: string;
  reportCount?: number;
}

export default function AdminReportsPage() {
  const t = useTranslations();
  const [data, setData] = useState<ReportsResponse | null>(null);
  const [trafficStats, setTrafficStats] = useState<TrafficStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const [trafficStatsLoading, setTrafficStatsLoading] = useState(false);
  const [trafficStatsError, setTrafficStatsError] = useState<string | null>(null);
  const [contactCount, setContactCount] = useState<number | null>(null);
  const [notifStats, setNotifStats] = useState<NotificationStats | null>(null);
  const [timeline, setTimeline] = useState<TimelineEvent[] | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  const fetchReports = async (adminToken: string) => {
    try {
      setLoading(true);
      setError(null);
      setTrafficStats(null);
      setTrafficStatsError(null);
      setContactCount(null);
      setNotifStats(null);

      const headers = { Authorization: `Bearer ${adminToken}` };

      const [reportsResponse, contactsResponse, notifResponse] = await Promise.all([
        fetch(`/api/admin/reports?token=${encodeURIComponent(adminToken)}`, { headers }),
        fetch(`/api/admin/contacts?token=${encodeURIComponent(adminToken)}`, { headers }),
        fetch(`/api/admin/notifications?token=${encodeURIComponent(adminToken)}`, { headers }),
      ]);

      if (!reportsResponse.ok) {
        if (reportsResponse.status === 401) {
          throw new Error("Token invalide");
        }
        throw new Error("Failed to fetch reports");
      }
      const reportsJson: ReportsResponse = await reportsResponse.json();
      setData(reportsJson);

      // Fetch timeline in background (non-blocking)
      fetchTimeline(adminToken);

      if (contactsResponse.ok) {
        const { count } = await contactsResponse.json();
        setContactCount(count);
      }

      if (notifResponse.ok) {
        const notifJson: NotificationStats = await notifResponse.json();
        setNotifStats(notifJson);
      }
    } catch (err) {
      console.error("Error fetching reports:", err);
      setError(err instanceof Error ? err.message : "Failed to load reports");
    } finally {
      setLoading(false);
    }
  };

  const fetchTimeline = async (adminToken: string) => {
    try {
      setTimelineLoading(true);
      setTimelineError(null);
      const headers = { Authorization: `Bearer ${adminToken}` };
      const res = await fetch(`/api/admin/timeline?token=${encodeURIComponent(adminToken)}`, { headers });
      if (!res.ok) throw new Error("Échec du chargement de la timeline");
      const json = await res.json();
      setTimeline(json.events);
    } catch (err) {
      setTimelineError(err instanceof Error ? err.message : "Erreur inconnue");
    } finally {
      setTimelineLoading(false);
    }
  };

  const fetchTrafficStats = async () => {
    if (!token) return;
    try {
      setTrafficStatsLoading(true);
      setTrafficStatsError(null);
      const headers = { Authorization: `Bearer ${token}` };
      const statsResponse = await fetch(`/api/admin/stats?token=${encodeURIComponent(token)}`, {
        headers,
      });
      if (!statsResponse.ok) {
        if (statsResponse.status === 401) {
          throw new Error("Token invalide");
        }
        if (statsResponse.status === 429) {
          throw new Error("Trop de requêtes. Réessayez dans une minute.");
        }
        throw new Error("Échec du chargement des stats");
      }
      const statsJson: TrafficStats = await statsResponse.json();
      setTrafficStats(statsJson);
    } catch (err) {
      setTrafficStatsError(err instanceof Error ? err.message : "Échec du chargement des stats");
    } finally {
      setTrafficStatsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    fetchReports(token);
  };

  const formatDate = (isoString: string) => {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat("fr-CA", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "America/Toronto",
    }).format(date);
  };

  const getTypeLabel = (type: string) => {
    const labels: Record<string, string> = {
      panne: "Panne complète",
      retard: "Retard important",
      autre: "Autre problème",
      portes: "Portes ne s'ouvrent pas",
    };
    return labels[type] || type;
  };

  const getTypeColor = (type: string) => {
    const colors: Record<string, string> = {
      panne: "bg-red-100 text-red-800",
      retard: "bg-amber-100 text-amber-800",
      autre: "bg-gray-100 text-gray-800",
      portes: "bg-sky-100 text-sky-800",
    };
    return colors[type] || "bg-gray-100 text-gray-800";
  };

  const getStatusLabel = (status: string) => {
    const labels: Record<string, string> = {
      ok: "✅ Normal",
      panne: "🚨 Panne",
      perturbation: "⚠️ Perturbation",
      maintenance: "🔧 Maintenance",
      manyReports: "🔶 Signalements",
    };
    return labels[status] ?? status;
  };

  const getIncidentTypeLabel = (type: string) => {
    const labels: Record<string, string> = {
      panne: "🚨 Panne",
      perturbation: "⚠️ Perturbation",
      reprise: "✅ Reprise",
      deviation: "↩️ Déviation",
      maintenance: "🔧 Maintenance",
    };
    return labels[type] ?? type;
  };

  const getIncidentTypeBg = (type: string) => {
    const colors: Record<string, string> = {
      panne: "bg-red-50 border-red-300",
      perturbation: "bg-amber-50 border-amber-300",
      reprise: "bg-emerald-50 border-emerald-300",
      deviation: "bg-sky-50 border-sky-300",
      maintenance: "bg-blue-50 border-blue-300",
    };
    return colors[type] ?? "bg-gray-50 border-gray-300";
  };

  const getSourceLabel = (source?: string) => {
    const labels: Record<string, string> = {
      twilio: "SMS",
      "rem-scrape": "Scraping",
    };
    return labels[source ?? ""];
  };

  const getSourceColor = (source?: string) => {
    const colors: Record<string, string> = {
      twilio: "bg-purple-100 text-purple-800",
      "rem-scrape": "bg-orange-100 text-orange-800",
    };
    return colors[source ?? ""] ?? "bg-gray-100 text-gray-600";
  };

  const buildResolutionMap = (events: TimelineEvent[]) => {
    const incidentById = new Map<string, TimelineEvent>();
    const repriseEvents: TimelineEvent[] = [];
    for (const ev of events) {
      if (ev.type === "incident") {
        incidentById.set(ev.id, ev);
        if (ev.incidentType === "reprise" || ev.incidentType === "reprise_graduelle") {
          repriseEvents.push(ev);
        }
      }
    }
    const resolvedBy = new Map<string, string>(); // resolved incident id -> resolver event id
    for (const ev of events) {
      if (ev.type !== "incident" || ev.isActive) continue;

      // Explicit link stored by the webhook
      if (ev.resolvedByIncidentId) {
        resolvedBy.set(ev.id, `incident-${ev.resolvedByIncidentId}`);
        continue;
      }

      // Heuristic fallback for older incidents: find the closest reprise event
      // with overlapping sections that happened after this incident.
      const evSections = new Set(ev.affectedSections ?? []);
      const evResolvedAt = ev.resolvedAt ? new Date(ev.resolvedAt).getTime() : null;
      let best: { id: string; score: number } | null = null;
      for (const rep of repriseEvents) {
        if (rep.timestamp <= ev.timestamp) continue;
        const repSections = rep.affectedSections ?? [];
        const overlap = repSections.some((s) => evSections.has(s));
        if (!overlap) continue;

        const repTime = new Date(rep.timestamp).getTime();
        const resolvedAtDelta = evResolvedAt ? Math.abs(evResolvedAt - repTime) : Infinity;
        const score = resolvedAtDelta !== Infinity ? resolvedAtDelta : repTime - new Date(ev.timestamp).getTime();
        if (best === null || score < best.score) {
          best = { id: rep.id, score };
        }
      }
      if (best) {
        resolvedBy.set(ev.id, best.id);
      }
    }
    return { incidentById, resolvedBy };
  };

  const formatDay = (isoString: string) => {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat("fr-CA", {
      weekday: "long",
      month: "long",
      day: "numeric",
      timeZone: "America/Toronto",
    }).format(date);
  };

  const getDayKey = (isoString: string) => {
    const date = new Date(isoString);
    return new Intl.DateTimeFormat("fr-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "America/Toronto",
    }).format(date);
  };

  if (!submitted) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow-lg p-8 max-w-md w-full">
          <h1 className="text-2xl font-bold text-gray-900 mb-4">
            Accès Admin - Rapports Utilisateurs
          </h1>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="token" className="block text-sm font-medium text-gray-700 mb-2">
                Token d&apos;accès
              </label>
              <input
                id="token"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                placeholder="Entrez le token admin"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full bg-emerald-600 text-white py-2 px-4 rounded-lg hover:bg-emerald-700 font-medium"
            >
              Accéder
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-emerald-600 mx-auto mb-4"></div>
          <p className="text-gray-600">Chargement des rapports...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-red-50 border border-red-200 rounded-xl p-8 max-w-md w-full text-center">
          <div className="text-red-600 text-4xl mb-4">⚠️</div>
          <p className="text-red-800 font-medium mb-4">{error}</p>
          <button
            onClick={() => {
              setSubmitted(false);
              setToken("");
              setError(null);
            }}
            className="text-red-600 hover:text-red-800 underline"
          >
            Réessayer
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="max-w-6xl mx-auto px-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
            <h2 className="text-2xl font-bold text-gray-900 mb-4">
              Rapports Utilisateurs - 24 dernières heures
            </h2>
            <div className="flex flex-wrap gap-6 mt-4">
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-600">Total:</span>
                <span className="text-2xl font-bold text-gray-900">{data.total}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-600">🚫 Panne:</span>
                <span className="text-xl font-semibold text-red-600">{data.byType.panne}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-600">⏱️ Retard:</span>
                <span className="text-xl font-semibold text-amber-600">{data.byType.retard}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-600">🚪 Portes:</span>
                <span className="text-xl font-semibold text-sky-600">{data.byType.portes}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-600">❓ Autre:</span>
                <span className="text-xl font-semibold text-gray-600">{data.byType.autre}</span>
              </div>
            </div>
            {contactCount !== null && (
              <div className="mt-4 pt-4 border-t border-gray-100">
                <span className="text-sm text-gray-600">{t("admin.contactMessages")}:</span>
                <span className="text-xl font-bold text-gray-900 ml-2">{contactCount}</span>
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
            <h2 className="text-2xl font-bold text-gray-900 mb-4">
              Trafic du Site
            </h2>
            {!trafficStats ? (
              <div>
                <p className="text-sm text-gray-600 mb-4">
                  Les stats sont calculées à partir des logs Cloud Run. Chargez-les sur demande pour limiter les appels API.
                </p>
                <button
                  type="button"
                  onClick={fetchTrafficStats}
                  disabled={trafficStatsLoading}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed font-medium"
                >
                  {trafficStatsLoading ? (
                    <>
                      <span className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                      Chargement…
                    </>
                  ) : (
                    "Afficher les stats de trafic"
                  )}
                </button>
                {trafficStatsError && (
                  <p className="mt-3 text-sm text-red-600">{trafficStatsError}</p>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="border-b border-gray-200 pb-4">
                  <h3 className="text-sm font-semibold text-gray-700 mb-2">Dernière heure</h3>
                  <div className="flex gap-6">
                    <div>
                      <span className="text-xs text-gray-600">Visiteurs uniques:</span>
                      <span className="text-xl font-bold text-emerald-600 ml-2">
                        {trafficStats.lastHour.uniqueVisitors}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-600">Requêtes totales:</span>
                      <span className="text-xl font-bold text-gray-900 ml-2">
                        {trafficStats.lastHour.totalVisits}
                      </span>
                    </div>
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-gray-700 mb-2">24 dernières heures</h3>
                  <div className="flex gap-6">
                    <div>
                      <span className="text-xs text-gray-600">Visiteurs uniques:</span>
                      <span className="text-xl font-bold text-emerald-600 ml-2">
                        {trafficStats.last24h.uniqueVisitors}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-gray-600">Requêtes totales:</span>
                      <span className="text-xl font-bold text-gray-900 ml-2">
                        {trafficStats.last24h.totalVisits}
                      </span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={fetchTrafficStats}
                  disabled={trafficStatsLoading}
                  className="text-sm text-emerald-600 hover:text-emerald-700 font-medium"
                >
                  {trafficStatsLoading ? "Chargement…" : "Actualiser les stats"}
                </button>
              </div>
            )}
          </div>
          {/* Notifications card */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
            <h2 className="text-2xl font-bold text-gray-900 mb-4">
              Notifications Push
            </h2>
            {notifStats === null ? (
              <p className="text-sm text-gray-500">Chargement…</p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-6">
                  <div>
                    <span className="text-sm text-gray-600">📱 Appareils enregistrés:</span>
                    <span className="text-2xl font-bold text-gray-900 ml-2">
                      {notifStats.registeredTokens}
                    </span>
                  </div>
                  <div>
                    <span className="text-sm text-gray-600">📨 Envoyées (24h):</span>
                    <span className="text-2xl font-bold text-emerald-600 ml-2">
                      {notifStats.sentLast24h}
                    </span>
                  </div>
                </div>
                {notifStats.events.length > 0 && (
                  <div className="pt-3 border-t border-gray-100">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                      Événements récents
                    </p>
                    <ul className="space-y-2">
                      {notifStats.events.slice(0, 5).map((ev, idx) => (
                        <li key={idx} className="text-xs text-gray-600">
                          <div className="flex items-center gap-2">
                            <span className="text-gray-400 shrink-0">
                              {formatDate(ev.timestamp)}
                            </span>
                            <span>
                              {getStatusLabel(ev.oldStatus)} → {getStatusLabel(ev.newStatus)}
                            </span>
                            {ev.deferred && (
                              <span className="text-gray-400 bg-gray-100 rounded px-1 text-[10px] shrink-0">différé</span>
                            )}
                            <span className="ml-auto shrink-0 text-right">
                              {ev.attempted != null ? (
                                <>
                                  {ev.totalTokens != null && (
                                    <span className="text-gray-400 mr-1">
                                      {ev.totalTokens} total
                                      {ev.totalTokens > ev.attempted
                                        ? ` · ${ev.totalTokens - ev.attempted} filtré${ev.totalTokens - ev.attempted > 1 ? "s" : ""}`
                                        : null}
                                      {" · "}
                                    </span>
                                  )}
                                  <span className={ev.failureCount ? "text-emerald-600 font-medium" : "text-gray-500"}>
                                    {ev.sentCount} ✓
                                  </span>
                                  {ev.failureCount ? (
                                    <span className="text-red-500 font-medium ml-1">
                                      {ev.failureCount} ✗
                                    </span>
                                  ) : null}
                                  <span className="text-gray-400 ml-1">/ {ev.attempted}</span>
                                </>
                              ) : (
                                <span className="text-gray-500">
                                  {ev.sentCount} envoi{ev.sentCount !== 1 ? "s" : ""}
                                </span>
                              )}
                            </span>
                          </div>
                          {ev.errorCounts && Object.keys(ev.errorCounts).length > 0 && (
                            <div className="mt-0.5 text-red-400">
                              {Object.entries(ev.errorCounts).map(([code, count]) => (
                                <span key={code} className="mr-2">{code}: {count}</span>
                              ))}
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {notifStats.events.length === 0 && (
                  <p className="text-sm text-gray-400">Aucune notification envoyée dans les 24 dernières heures.</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* 7-day timeline */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-6 mb-6">
          <h2 className="text-xl font-bold text-gray-900 mb-4">
            Chronologie — 7 derniers jours
          </h2>
          {timelineLoading && (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <span className="animate-spin rounded-full h-4 w-4 border-2 border-emerald-500 border-t-transparent" />
              Chargement…
            </div>
          )}
          {timelineError && (
            <p className="text-sm text-red-600">{timelineError}</p>
          )}
          {timeline && timeline.length === 0 && (
            <p className="text-sm text-gray-400">Aucun événement dans les 7 derniers jours.</p>
          )}
          {timeline && timeline.length > 0 && (() => {
            const { incidentById, resolvedBy } = buildResolutionMap(timeline);

            // Group events by day (oldest first = already sorted)
            const days: { key: string; label: string; events: TimelineEvent[] }[] = [];
            for (const ev of timeline) {
              const key = getDayKey(ev.timestamp);
              const existing = days.find((d) => d.key === key);
              if (existing) {
                existing.events.push(ev);
              } else {
                days.push({ key, label: formatDay(ev.timestamp), events: [ev] });
              }
            }
            // Show newest day first
            days.reverse();
            return (
              <div className="space-y-6">
                {days.map((day) => (
                  <div key={day.key}>
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3 capitalize">
                      {day.label}
                    </p>
                    <div className="relative border-l-2 border-gray-200 pl-5 space-y-3">
                      {[...day.events].reverse().map((ev) => {
                        if (ev.type === "incident") {
                          const resolverId = resolvedBy.get(ev.id);
                          const resolver = resolverId ? incidentById.get(resolverId) : undefined;
                          const sourceLabel = getSourceLabel(ev.source);
                          return (
                            <div
                              key={ev.id}
                              id={ev.id}
                              className={`relative rounded-lg border px-4 py-3 text-sm ${getIncidentTypeBg(ev.incidentType ?? "")}`}
                            >
                              <span className="absolute -left-[25px] top-3.5 w-3 h-3 rounded-full bg-gray-400 border-2 border-white" />
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold">{getIncidentTypeLabel(ev.incidentType ?? "")}</span>
                                  {sourceLabel && (
                                    <span className={`text-[10px] uppercase font-medium px-1.5 py-0.5 rounded ${getSourceColor(ev.source)}`}>
                                      {sourceLabel}
                                    </span>
                                  )}
                                </div>
                                <span className="text-xs text-gray-500 shrink-0">{formatDate(ev.timestamp)}</span>
                              </div>
                              {ev.description && (
                                <p className="mt-1 text-gray-700 text-xs">{ev.description}</p>
                              )}
                              {ev.affectedSections && ev.affectedSections.length > 0 && (
                                <p className="mt-1 text-xs text-gray-500">
                                  Sections: {ev.affectedSections.join(", ")}
                                </p>
                              )}
                              {resolver && (
                                <p className="mt-1.5 text-xs">
                                  <span className="text-gray-500">Résolu par</span>{" "}
                                  <a
                                    href={`#${resolver.id}`}
                                    className="inline-flex items-center gap-0.5 font-medium text-emerald-700 hover:text-emerald-800 hover:underline"
                                  >
                                    {getIncidentTypeLabel(resolver.incidentType ?? "")}
                                    <span className="text-gray-400">· {formatDate(resolver.timestamp)}</span>
                                  </a>
                                </p>
                              )}
                            </div>
                          );
                        }
                        if (ev.type === "threshold") {
                          return (
                            <div
                              key={ev.id}
                              className="relative rounded-lg border border-orange-300 bg-orange-50 px-4 py-3 text-sm"
                            >
                              <span className="absolute -left-[25px] top-3.5 w-3 h-3 rounded-full bg-orange-400 border-2 border-white" />
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="font-semibold">
                                  🔶 Seuil atteint{ev.reportCount != null ? ` — ${ev.reportCount} signalements` : ""}
                                </span>
                                <span className="text-xs text-gray-500 shrink-0">{formatDate(ev.timestamp)}</span>
                              </div>
                              {ev.notifTitle && (
                                <p className="mt-1 text-xs font-medium text-orange-700">{ev.notifTitle}</p>
                              )}
                              {ev.notifBody && (
                                <p className="text-xs text-orange-600">{ev.notifBody}</p>
                              )}
                              <p className="mt-1 text-xs text-gray-500">
                                {ev.sentCount} notification{ev.sentCount !== 1 ? "s" : ""} envoyée{ev.sentCount !== 1 ? "s" : ""}
                                {ev.attempted != null && ` / ${ev.attempted} appareils`}
                                {ev.deferred && " · différé"}
                              </p>
                            </div>
                          );
                        }
                        // notification
                        return (
                          <div
                            key={ev.id}
                            className="relative rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm"
                          >
                            <span className="absolute -left-[25px] top-3.5 w-3 h-3 rounded-full bg-blue-400 border-2 border-white" />
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <span className="font-semibold">
                                📨 Notification — {getStatusLabel(ev.oldStatus ?? "")} → {getStatusLabel(ev.newStatus ?? "")}
                              </span>
                              <span className="text-xs text-gray-500 shrink-0">{formatDate(ev.timestamp)}</span>
                            </div>
                            {ev.notifTitle && (
                              <p className="mt-1 text-xs font-medium text-blue-800">{ev.notifTitle}</p>
                            )}
                            {ev.notifBody && (
                              <p className="text-xs text-blue-700">{ev.notifBody}</p>
                            )}
                            <p className="mt-1 text-xs text-gray-500">
                              {ev.sentCount} ✓
                              {ev.failureCount ? <span className="text-red-500 ml-1">{ev.failureCount} ✗</span> : null}
                              {ev.attempted != null && ` / ${ev.attempted}`}
                              {ev.deferred && " · différé"}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            );
          })()}
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                    Date/Heure
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                    Type
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                    Station
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                    Source
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                    Message (debug)
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                    IP Hash
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase tracking-wider">
                    User-Agent
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.reports.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-gray-500">
                      Aucun rapport dans les dernières 24 heures
                    </td>
                  </tr>
                ) : (
                  data.reports.map((report) => (
                    <tr key={report.id} className="hover:bg-gray-50">
                      <td className="px-4 py-3 text-sm text-gray-900">
                        {formatDate(report.timestamp)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getTypeColor(
                            report.type
                          )}`}
                        >
                          {getTypeLabel(report.type)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600">
                        {report.stationId
                          ? getStationName(report.stationId, "fr" as Locale)
                          : "Non spécifiée"}
                      </td>
                      <td className="px-4 py-3">
                        {report.source === "facebook" || report.source === "agora" ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-blue-100 text-blue-800">
                            Réseaux
                          </span>
                        ) : (
                          <span className="text-sm text-gray-500">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm text-gray-600 max-w-xs">
                        {report.messagePreview ? (
                          <span
                            title={report.messagePreview}
                            className="line-clamp-2 block"
                          >
                            {report.messagePreview}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm font-mono text-gray-500">
                        {report.ipHash}
                      </td>
                      <td
                        className="px-4 py-3 text-xs text-gray-500 max-w-[200px] truncate"
                        title={report.userAgent ?? undefined}
                      >
                        {report.userAgent ? (
                          <span className="font-sans">{report.userAgent}</span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        
        <BuildInfo />
      </div>
    </div>
  );
}
