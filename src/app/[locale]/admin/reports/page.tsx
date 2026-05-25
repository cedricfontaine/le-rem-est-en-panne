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
