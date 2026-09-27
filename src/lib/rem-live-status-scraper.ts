import { randomUUID } from "crypto";
import { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { updateGlobalStatus } from "@/lib/global-status";
import { maybeSendNotifications } from "@/lib/push-notifications";
import { stations, sections, getSectionsBetweenStations } from "@/lib/stations";
import type { GlobalStatus, IncidentType } from "@/lib/types";
import { REM_STATUS_URL_FR } from "@/lib/rem-status-scraper";

/**
 * Scraper for the "Réseau" tab (#tab-service) of the official REM "État du
 * service" page — a second, independent source of truth for live incidents
 * (as opposed to the planned interruptions handled by rem-status-scraper.ts).
 * Backs up the Twilio SMS webhook: if an SMS is missed or dropped, this scrape
 * can still create the incident and trigger notifications.
 */

/** Firestore `source` tag for incidents created by this scraper. */
export const REM_LIVE_SOURCE = "rem-scrape";

export interface ScrapedLiveIncident {
  /** REM's own incident id, from id="live-network-incident--<id>". Stable across polls. */
  externalId: string;
  statusClass: string;
  label: string;
  stations: string[];
  details: string;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&rsquo;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&eacute;/g, "é")
    .replace(/&egrave;/g, "è")
    .replace(/&agrave;/g, "à");
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, " ");
}

function collapse(text: string): string {
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

/**
 * Extracts the #tab-service panel's inner HTML, or null if the panel markup
 * isn't found (site structure changed / unexpected page). Callers must treat
 * null differently from an empty result: null means "scrape failed, don't
 * touch anything"; an empty array (no alert-wrapper found within a located
 * panel) means "service is genuinely normal, safe to resolve everything".
 */
function extractServicePanel(html: string): string | null {
  const panelStart = html.indexOf('id="tab-service"');
  if (panelStart === -1) return null;
  const contentStart = html.indexOf(">", panelStart) + 1;
  const after = html.indexOf(
    'class="live-network-status__tab-content"',
    contentStart
  );
  return html.slice(contentStart, after === -1 ? html.length : after);
}

/** Status-class keywords that indicate a full outage rather than a slowdown. */
const PANNE_CLASS_KEYWORDS = ["down", "closed", "interrupted", "stopped"];
/** Status-class keywords that indicate a slowdown rather than a full outage. */
const PERTURBATION_CLASS_KEYWORDS = ["delayed", "delay"];
const PANNE_LABEL_KEYWORDS = [
  "panne",
  "interrompu",
  "fermé",
  "ferme",
  "arrêt",
  "arret",
  "hors service",
];
const PERTURBATION_LABEL_KEYWORDS = [
  "ralentissement",
  "retard",
  "délai",
  "delai",
  "attente",
];

// "Travaux planifiés" = planned/scheduled works, not an unexpected outage.
// Checked against label AND details since REM sometimes puts the "planifié"
// qualifier in the details text rather than the short label.
const MAINTENANCE_LABEL_KEYWORDS = [
  "travaux planifi",
  "maintenance planifi",
  "arrêt planifié",
  "arret planifie",
];

// Purely informational advisories REM publishes on the service page (e.g.
// back-to-school crowding notices: "forte affluence... achalandage élevé...
// prévoir vos déplacements"). These announce heavy ridership at one station,
// not a service problem — treating them as incidents would falsely flip the
// global status to "perturbation" and fire notifications.
const INFO_ADVISORY_KEYWORDS = [
  "forte affluence",
  "achalandage",
  "prévoir vos déplacements",
];

/**
 * True when a scraped entry is only an informational advisory (crowding,
 * schedule guidance) rather than an actual disruption. A real disruption
 * keyword ("interrompu", "travaux planifiés"...) in the same text wins over
 * the advisory wording.
 */
export function isInformationalAdvisory(label: string, details: string): boolean {
  const text = `${label} ${details}`.toLowerCase();
  if (!INFO_ADVISORY_KEYWORDS.some((kw) => text.includes(kw))) return false;
  const hasDisruptionKeyword =
    PANNE_LABEL_KEYWORDS.some((kw) => text.includes(kw)) ||
    PANNE_CLASS_KEYWORDS.some((kw) => text.includes(kw)) ||
    MAINTENANCE_LABEL_KEYWORDS.some((kw) => text.includes(kw));
  return !hasDisruptionKeyword;
}

/**
 * Classifies a live incident as panne, perturbation, or maintenance from
 * REM's own status class and/or the French label/details. Returns null when
 * nothing matches: like sms-parser.ts, an alert with no disruption keyword
 * is informational (parking notices, event guidance...) and must not be
 * stored as an incident. Only the "service_delayed" status class has been
 * observed in production so far — the class lists may need widening once
 * other entries are seen.
 */
export function classifyLiveIncidentType(
  statusClass: string,
  label: string,
  details: string = ""
): IncidentType | null {
  const cls = statusClass.toLowerCase();
  const lbl = label.toLowerCase();
  const dtl = details.toLowerCase();
  if (PANNE_CLASS_KEYWORDS.some((kw) => cls.includes(kw))) return "panne";
  if (MAINTENANCE_LABEL_KEYWORDS.some((kw) => lbl.includes(kw) || dtl.includes(kw))) {
    return "maintenance";
  }
  if (PANNE_LABEL_KEYWORDS.some((kw) => lbl.includes(kw))) return "panne";
  // The free-text label is unreliable on its own (REM labels informational
  // notices "Perturbation" too), so perturbation needs REM's structured
  // status class or slowdown wording in the label/details.
  if (
    PERTURBATION_CLASS_KEYWORDS.some((kw) => cls.includes(kw)) ||
    PERTURBATION_LABEL_KEYWORDS.some((kw) => lbl.includes(kw) || dtl.includes(kw))
  ) {
    return "perturbation";
  }
  return null;
}

/** Normalize for accent/dash-insensitive station name matching. */
function normalizeForMatch(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[‐-―]/g, "-") // en/em dashes → hyphen
    .toLowerCase()
    .trim();
}

/** Matches a scraped station name (e.g. "Fairview–Pointe-Claire") to a station id. */
function matchStationId(name: string): string | null {
  const normalized = normalizeForMatch(name);
  for (const station of stations) {
    const nameFr = normalizeForMatch(station.name.fr);
    const nameEn = normalizeForMatch(station.name.en);
    if (
      normalized === nameFr ||
      normalized === nameEn ||
      nameFr.includes(normalized) ||
      normalized.includes(nameFr)
    ) {
      return station.id;
    }
  }
  return null;
}

/** Resolves affected sections from matched station ids, same fallback logic as sms-parser. */
function sectionsForStations(stationIds: string[]): string[] {
  if (stationIds.length >= 2) {
    return getSectionsBetweenStations(stationIds[0], stationIds[1]);
  }
  if (stationIds.length === 1) {
    return sections
      .filter((s) => s.fromStation === stationIds[0] || s.toStation === stationIds[0])
      .map((s) => s.id);
  }
  return [];
}

/**
 * Parses the #tab-service panel into structured live incidents. Returns null
 * if the panel wasn't found at all (see extractServicePanel), or an array
 * (possibly empty) otherwise.
 */
export function parseLiveIncidents(html: string): ScrapedLiveIncident[] | null {
  const panel = extractServicePanel(html);
  if (panel === null) return null;

  const blocks = panel.split("live-network-status__alert-wrapper").slice(1);
  const results: ScrapedLiveIncident[] = [];

  for (const block of blocks) {
    const idMatch = block.match(/id="live-network-incident--(\d+)"/);
    if (!idMatch) continue;
    const externalId = idMatch[1];

    const classMatch = block.match(
      /live-network-status__alert-content\s+([a-z_]+)"/
    );
    const statusClass = classMatch ? classMatch[1] : "";

    const labelMatch = block.match(
      /live-network-status__header-title">([^<]*)</
    );
    const label = labelMatch ? collapse(labelMatch[1]) : "";

    const stationsBlockMatch = block.match(
      /live-network-status__trip-stations">([\s\S]*?)<\/div>/
    );
    const stationNames: string[] = [];
    if (stationsBlockMatch) {
      const h4Matches = stationsBlockMatch[1].matchAll(/<h4>([^<]*)<\/h4>/g);
      for (const m of h4Matches) {
        const name = collapse(m[1]);
        if (name) stationNames.push(name);
      }
    }

    const detailsBlockMatch = block.match(
      /live-network-status__trip-details-text">([\s\S]*?)<\/div>/
    );
    const details = detailsBlockMatch ? collapse(stripTags(detailsBlockMatch[1])) : "";

    results.push({ externalId, statusClass, label, stations: stationNames, details });
  }

  return results;
}

async function fetchPage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (le-rem-est-en-panne.ca bot)" },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  return res.text();
}

export async function scrapeLiveIncidents(): Promise<ScrapedLiveIncident[] | null> {
  const html = await fetchPage(REM_STATUS_URL_FR);
  return parseLiveIncidents(html);
}

interface SyncResult {
  created: number;
  resolved: number;
  skipped: number;
}

/**
 * Syncs live incidents scraped from rem.info into the `incidents` collection.
 * Creates a new incident (source: "rem-scrape") for each scraped entry not
 * already tracked, resolves any previously-scraped incident that's no longer
 * present on the site, and — like the Twilio webhook — recomputes the global
 * status and fires push notifications on any real transition.
 *
 * Returns null if the scrape failed (panel not found) so callers can log
 * without treating it as "nothing to do".
 */
export async function syncRemLiveIncidents(db: Firestore): Promise<SyncResult | null> {
  const scraped = await scrapeLiveIncidents();
  if (scraped === null) {
    console.error("[REM Live Scrape] #tab-service panel not found — skipping sync");
    return null;
  }

  const activeSnap = await db
    .collection(COLLECTIONS.INCIDENTS)
    .where("isActive", "==", true)
    .get();

  const activeScrapeByExternalId = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  const activeStationSet = new Set<string>();
  let hasActiveNetworkWide = false;
  activeSnap.docs.forEach((doc) => {
    const data = doc.data();
    if (data.source === REM_LIVE_SOURCE && data.externalId) {
      activeScrapeByExternalId.set(data.externalId, doc);
    }
    const stations: string[] = data.affectedStations ?? [];
    if (stations.length === 0) hasActiveNetworkWide = true;
    stations.forEach((s: string) => activeStationSet.add(s));
  });

  // Most-recent active incident, for chain inheritance (same rule as the
  // Twilio webhook: a new alert continues the ongoing chain).
  const activeHead = [...activeSnap.docs].sort((a, b) => {
    const ta = a.data().timestamp?.toMillis?.() ?? 0;
    const tb = b.data().timestamp?.toMillis?.() ?? 0;
    return tb - ta;
  })[0];

  const scrapedIds = new Set(scraped.map((s) => s.externalId));

  // Recent scrape docs for the scraped externalIds, active or not: a doc
  // superseded by an SMS alert is no longer active but still identifies the
  // same site-side incident, so a re-created doc must reuse its chain
  // instead of starting a new one (which would split the outage in stats).
  const knownChainByExternalId = new Map<string, string>();
  const knownTsByExternalId = new Map<string, number>();
  {
    const recentMs = Date.now() - 48 * 60 * 60 * 1000;
    const ids = [...scrapedIds].filter((id) => !activeScrapeByExternalId.has(id));
    for (let i = 0; i < ids.length; i += 30) {
      const chunk = ids.slice(i, i + 30);
      if (chunk.length === 0) continue;
      const snap = await db
        .collection(COLLECTIONS.INCIDENTS)
        .where("source", "==", REM_LIVE_SOURCE)
        .where("externalId", "in", chunk)
        .get();
      for (const doc of snap.docs) {
        const data = doc.data();
        const ts = data.timestamp?.toMillis?.() ?? 0;
        if (ts < recentMs) continue; // externalIds may eventually be reused
        const existingTs = knownTsByExternalId.get(data.externalId) ?? 0;
        if (ts > existingTs) {
          knownTsByExternalId.set(data.externalId, ts);
          knownChainByExternalId.set(data.externalId, data.chainId ?? doc.id);
        }
      }
    }
  }

  const prevStatusDoc = await db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get();
  const prevStatus: GlobalStatus = prevStatusDoc.data()?.globalStatus ?? "ok";

  const batch = db.batch();
  let created = 0;
  let resolved = 0;
  let skipped = 0;
  let lastAffectedSections: string[] = [];
  let lastIncidentType: IncidentType | undefined;

  for (const incident of scraped) {
    if (activeScrapeByExternalId.has(incident.externalId)) continue;

    // Purely informational advisories (crowding notices, travel guidance)
    // are not incidents — don't create a doc, don't touch the global status.
    if (isInformationalAdvisory(incident.label, incident.details)) {
      skipped++;
      continue;
    }

    const stationIds = incident.stations
      .map(matchStationId)
      .filter((id): id is string => id !== null);

    // Avoid a duplicate parallel incident if an active incident from any
    // source (e.g. Twilio) already reports on one of the same stations. A
    // network-wide scrape (no matched station) matches any active network-wide
    // incident — e.g. an SMS "Reprise graduelle ensemble du réseau" already
    // covers the same alert, and creating a second doc would show twice.
    if (
      stationIds.some((id) => activeStationSet.has(id)) ||
      (stationIds.length === 0 && hasActiveNetworkWide)
    ) {
      skipped++;
      continue;
    }

    const type = classifyLiveIncidentType(incident.statusClass, incident.label, incident.details);

    // No disruption keyword anywhere (informational notice with an unknown
    // status class/label): not an incident — don't create a doc.
    if (type === null) {
      skipped++;
      continue;
    }

    const affectedSections = sectionsForStations(stationIds);

    // Chain: same externalId = same site-side incident → reuse its chain,
    // even if the previous doc was superseded by an SMS alert. Otherwise a
    // network-wide alert (no matched station) joins the most recent active
    // chain, like the Twilio webhook does. Only genuinely new incidents get
    // a fresh chain.
    const chainId =
      knownChainByExternalId.get(incident.externalId) ??
      (stationIds.length === 0 && activeHead
        ? activeHead.data().chainId ?? activeHead.id
        : undefined) ??
      randomUUID();

    const ref = db.collection(COLLECTIONS.INCIDENTS).doc();
    batch.set(ref, {
      rawMessage: `${incident.label}: ${incident.details}`.trim(),
      type,
      affectedSections,
      affectedStations: stationIds,
      description: incident.details || incident.label,
      timestamp: new Date(),
      resolvedAt: null,
      isActive: true,
      source: REM_LIVE_SOURCE,
      externalId: incident.externalId,
      chainId,
    });
    created++;
    lastAffectedSections = affectedSections;
    lastIncidentType = type;
  }

  const resolvedDocs: FirebaseFirestore.QueryDocumentSnapshot[] = [];
  for (const [externalId, doc] of activeScrapeByExternalId) {
    if (scrapedIds.has(externalId)) continue;
    batch.update(doc.ref, { isActive: false, resolvedAt: new Date() });
    resolved++;
    lastAffectedSections = doc.data().affectedSections ?? [];
    lastIncidentType = doc.data().type;
    resolvedDocs.push(doc);
  }

  // Create a single scraping resolution event for all incidents resolved in this
  // sync, and link every resolved doc back to it so the admin timeline can show
  // "Résolu par" for scraper resolutions too.
  if (resolvedDocs.length > 0) {
    const resolverRef = db.collection(COLLECTIONS.INCIDENTS).doc();
    const resolverSections = [
      ...new Set(resolvedDocs.flatMap((d) => (d.data().affectedSections ?? []) as string[])),
    ];
    const resolverStations = [
      ...new Set(resolvedDocs.flatMap((d) => (d.data().affectedStations ?? []) as string[])),
    ];
    const now = new Date();
    batch.set(resolverRef, {
      rawMessage: "Incident résolu (scraping)",
      type: "reprise",
      affectedSections: resolverSections,
      affectedStations: resolverStations,
      description: "Incident résolu suite à la mise à jour du site rem.info",
      timestamp: now,
      resolvedAt: now,
      isActive: false,
      source: REM_LIVE_SOURCE,
    });
    for (const doc of resolvedDocs) {
      batch.update(doc.ref, { resolvedByIncidentId: resolverRef.id });
    }
  }

  if (created > 0 || resolved > 0) {
    await batch.commit();
    const newStatus = await updateGlobalStatus(db);
    await maybeSendNotifications(prevStatus, newStatus, lastAffectedSections, lastIncidentType);
  }

  return { created, resolved, skipped };
}
