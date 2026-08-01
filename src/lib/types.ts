export type Locale = "fr" | "en";

export type Line = "a1" | "a3" | "a4";

export type GlobalStatus = "ok" | "perturbation" | "panne" | "maintenance" | "manyReports";

export type IncidentType = "panne" | "perturbation" | "reprise" | "reprise_graduelle" | "deviation" | "maintenance";

export type ReportType = "panne" | "retard" | "autre" | "portes";

export interface LocalizedString {
  fr: string;
  en: string;
}

export interface Station {
  id: string;
  name: LocalizedString;
  lines: Line[];
  order: number;
  /** ISO timestamp; if set and in the future, station is hidden from UI. */
  opensAt?: string;
}

export interface Section {
  id: string;
  fromStation: string;
  toStation: string;
  lines: Line[];
  opensAt?: string;
}

export interface LineInfo {
  id: Line;
  name: LocalizedString;
  color: string;
  opensAt?: string;
}

export interface Incident {
  id: string;
  rawMessage: string;
  type: IncidentType;
  affectedSections: string[];
  affectedStations: string[];
  description: string;
  timestamp: Date;
  resolvedAt: Date | null;
  isActive: boolean;
  source: "twilio" | "rem-scrape";
  /** REM's own incident id (rem-scrape source only), used for dedup across polls. */
  externalId?: string;
  /** UUID shared by every incident in a chain of successive alerts/updates. */
  chainId?: string;
  /** Back-link to the incident this one replaced (if any). */
  previousIncidentId?: string | null;
  /** Forward-link set when a later alert supersedes this one. */
  supersededByIncidentId?: string | null;
  /** Expected resumption time extracted from the SMS (e.g. "09h15"), if present. */
  resumptionTime?: string | null;
}

export interface Maintenance {
  id: string;
  title: LocalizedString;
  description: LocalizedString;
  affectedSections: string[];
  affectedStations: string[];
  startDate: Date;
  endDate: Date;
  isActive: boolean;
  createdAt: Date;
}

export type ReportSource = "web" | "facebook" | "agora";

export interface UserReport {
  id: string;
  stationId: string | null;
  type: ReportType;
  timestamp: Date;
  ipHash: string;
  expiresAt: Date;
  source?: ReportSource;
  externalId?: string;
  note?: string;
}

export interface CurrentStatus {
  globalStatus: GlobalStatus;
  hasActiveIncident: boolean;
  hasActiveMaintenance: boolean;
  activeIncidentsCount: number;
  activeMaintenancesCount: number;
  activeUserReports: number;
  affectedSections: string[];
  lastUpdate: Date;
}

// API Response types
export interface ReportsByType {
  panne: number;
  retard: number;
  autre: number;
  portes: number;
}

export interface UserReportsOverview {
  [stationId: string]: {
    panne: number;
    retard: number;
    autre: number;
    portes: number;
  };
}

/** Hour bucket (ISO date string at start of hour) and report count; only hours with >3 reports. */
export interface ReportsByHourEntry {
  hour: string; // ISO string, e.g. "2026-02-25T12:00:00.000Z"
  count: number;
  /** First report timestamp in this hour (ISO); for display range start */
  firstAt?: string;
  /** Last report timestamp in this hour (ISO); for display range end */
  lastAt?: string;
}

export interface StatusResponse {
  status: CurrentStatus;
  activeIncidents: Incident[];
  activeMaintenances: Maintenance[];
  userReportsCount: number; // Weighted count (for display)
  userReportsRawCount?: number; // Raw count (for threshold decision)
  userReportsByType: ReportsByType;
  userReportsOverview?: UserReportsOverview; // Grouped by station and type
  socialReportsCount?: number; // Reports with source=facebook or agora in last hour
  recentHistory: Incident[];
  /** Last 7 days: hours with more than 3 reports, chronological by panne date */
  reportsByHour?: ReportsByHourEntry[];
}

export interface MonthlyStatsMonth {
  /** Month key "yyyy-MM" in the America/Toronto timezone. */
  key: string;
  year: number;
  /** 1-12 */
  month: number;
  /** Days covered by this bucket (full month, or elapsed days for the current month). */
  daysInPeriod: number;
  /** Days with at least one service-affecting incident (panne/perturbation/deviation). */
  daysWithIncidents: number;
  /** Total incidents in the month (deduplicated by chain), maintenance included. */
  total: number;
  byType: {
    panne: number;
    perturbation: number;
    deviation: number;
    maintenance: number;
  };
  /** Sum of (resolvedAt - timestamp) for service-affecting incidents, in minutes. */
  downtimeMinutes: number;
  /** Community reports (web + social) in the month, from the reportsByHour aggregate. */
  communityReports: number;
}

export interface MonthlyStatsResponse {
  /** 12 buckets, chronological (oldest first), ending with the current month. */
  months: MonthlyStatsMonth[];
  totals: {
    /** Service-affecting incidents over the whole period (maintenance excluded). */
    incidents: number;
    downtimeMinutes: number;
    daysWithoutIncident: number;
    totalDays: number;
    /** % of days without a service-affecting incident, one decimal. */
    reliabilityPct: number;
    /** Community reports over the whole period. */
    communityReports: number;
  };
}

export interface NotificationTimeslot {
  days: number[];            // 0=Sun, 1=Mon, ..., 6=Sat
  startMinutes: number;      // 300–1485 (05:00–24:45)
  endMinutes: number;        // 315–1500 (05:15–01:00 next day)
  boardingStationId: string;
  alightingStationId: string;
}

export interface ReportRequest {
  type: ReportType;
  stationId?: string;
  note?: string;
}

export interface ReportResponse {
  success: boolean;
  message: string;
}
