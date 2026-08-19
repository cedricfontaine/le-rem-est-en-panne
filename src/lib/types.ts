export type Locale = "fr" | "en";

export type IncidentCause =
  | "signalisation"
  | "portes"
  | "meteo"
  | "alimentation"
  | "materiel_roulant"
  | "equipement"
  | "technique"
  | "externe"
  | "autre";

export type CauseBreakdown = Record<IncidentCause, number>;

/** Date-range filter for the stats page (days). */
export type StatsRange = "30" | "90" | "365";
/** Time-slot filter for the stats page. */
export type StatsSlot = "all" | "peak" | "offpeak";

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
  /** Announced future start of the interruption (e.g. "23h30" in "dès 23h30"), if present. */
  futureStartTime?: string | null;
  /** Earliest timestamp across the incident's chain — the real start of the disruption. */
  startedAt?: Date | null;
  /** Every event of the chain, chronological (oldest first), for the timeline view. */
  chainEvents?: ChainEvent[];
}

export interface ChainEvent {
  id: string;
  timestamp: Date;
  type: IncidentType;
  description: string;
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
  /** Worst active severity per section id (panne > deviation > perturbation > maintenance). */
  sectionSeverity?: Record<string, IncidentType>;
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
  /** Days with at least one official service-affecting incident (panne/perturbation/deviation). */
  daysWithIncidents: number;
  /** Total incidents in the month (deduplicated by chain), maintenance included. */
  total: number;
  byType: {
    panne: number;
    perturbation: number;
    deviation: number;
    maintenance: number;
  };
  /** Official incident downtime, clamped to service hours, in minutes. */
  downtimeMinutes: number;
  /** Part of downtimeMinutes falling in weekday rush hours, in minutes. */
  peakDowntimeMinutes: number;
  /** Scheduled service time in the month (daysInPeriod × 20 h), in minutes. */
  serviceMinutes: number;
  /** Planned maintenance overlap with service hours, in minutes (excluded from availability). */
  maintenanceMinutes: number;
  /** Days where community reports exceed the homepage history threshold without
   * an official service-affecting incident (inferred disruption, one per day max). */
  inferredDisruptions: number;
  /** Inferred downtime, measured from the first to the last report of each
   * report burst, in minutes. */
  inferredDowntimeMinutes: number;
}

/** One alert of a top outage's timeline (updates and recovery notices included). */
export interface TopOutageEvent {
  /** Event time, ISO string. */
  at: string;
  type: IncidentType;
  /** Alert text (raw message or description, unsubscribe footer stripped on render). */
  text: string;
}

/** One of the longest service-affecting incident chains in the stats window. */
export interface TopOutage {
  chainId: string;
  /** Chain start (first alert), ISO string. */
  start: string;
  /** First-alert-to-resolution duration in minutes (now if still active). */
  durationMinutes: number;
  type: IncidentType;
  cause: IncidentCause;
  description: string;
  affectedStations: string[];
  /** Whether the outage was still unresolved when computed. */
  ongoing: boolean;
  /** Every alert of the chain, chronological, recovery notices included. */
  events: TopOutageEvent[];
}

export interface MonthlyStatsResponse {
  /** Chronological buckets (oldest first), ending with the current month. Starts
   * at the first month with data, at most 12 buckets. Reflects the range/slot filters. */
  months: MonthlyStatsMonth[];
  totals: {
    /** Service-affecting incidents over the whole period (maintenance excluded). */
    incidents: number;
    /** Inferred disruption days over the whole period. */
    inferredDisruptions: number;
    /** Downtime from official incidents, clamped to service hours, in minutes. */
    downtimeMinutes: number;
    /** Inferred downtime (first-to-last report per burst), in minutes. */
    inferredDowntimeMinutes: number;
    /** Official downtime minutes falling within weekday rush-hour windows. */
    peakDowntimeMinutes: number;
    /** Scheduled service time over the whole period, in minutes. */
    serviceMinutes: number;
    /** Planned maintenance overlap with service hours, in minutes. */
    maintenanceMinutes: number;
    /** % of service time without an official incident (maintenance excluded
     * from the denominator), two decimals. */
    availabilityPct: number;
    /** Mean time to recovery: average raw duration of resolved service-affecting
     * incidents, in minutes (null if none resolved). */
    mttrMinutes: number | null;
    /** Number of resolved service-affecting incidents used for the MTTR. */
    mttrSampleSize: number;
    /** Days without an official incident. */
    daysWithoutIncident: number;
    totalDays: number;
    /** % of days without an official service-affecting incident, one decimal. */
    reliabilityPct: number;
  };
  /** Service-affecting incidents by reported cause, over the selected filters. */
  byCause: CauseBreakdown;
  /** The 5 longest service-affecting outages in the window (longest first). */
  topOutages: TopOutage[];
  /** Applied filters (echoed). */
  range: StatsRange;
  slot: StatsSlot;
  /** First day with data (yyyy-mm-dd, Toronto). */
  dataStart: string;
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
