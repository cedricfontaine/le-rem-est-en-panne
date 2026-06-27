import { createHash } from "crypto";
import { Firestore, FieldValue } from "firebase-admin/firestore";
import { COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import type { LocalizedString } from "@/lib/types";

/**
 * Scraper for the official REM "État du service" page.
 *
 * The page is server-rendered: the "Interruptions à venir" tab (#tab-interruption)
 * contains the planned interruptions ("Interruptions de service planifiées") directly
 * in the HTML, under stable `live-network-status__*` classes. The FR and EN pages share
 * the same structure and the same entry order, so we zip them by index to build the
 * bilingual content used by the `maintenances` collection.
 */

export const REM_STATUS_URL_FR =
  "https://rem.info/fr/se-deplacer/etat-du-service";
export const REM_STATUS_URL_EN =
  "https://rem.info/en/travelling/network-status";

/** A single planned interruption, ready to be stored as a maintenance. */
export interface ScrapedMaintenance {
  /** Deterministic id derived from the start date + stations, used for dedup. */
  externalId: string;
  title: LocalizedString;
  description: LocalizedString;
  startDate: Date;
  endDate: Date;
}

/** Raw fields parsed from a single entry of one (FR or EN) page. */
interface RawEntry {
  stations: string;
  dateRaw: string;
  details: string;
}

const FRENCH_MONTHS: Record<string, number> = {
  janvier: 0,
  février: 1,
  fevrier: 1,
  mars: 2,
  avril: 3,
  mai: 4,
  juin: 5,
  juillet: 6,
  août: 7,
  aout: 7,
  septembre: 8,
  octobre: 9,
  novembre: 10,
  décembre: 11,
  decembre: 11,
};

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

function collapse(text: string): string {
  return decodeEntities(text).replace(/\s+/g, " ").trim();
}

/**
 * Returns true when the given Eastern wall-clock date falls in daylight saving
 * time (EDT, UTC-4) rather than standard time (EST, UTC-5). US/Canada rule:
 * DST runs from the 2nd Sunday of March to the 1st Sunday of November.
 */
function isEasternDst(year: number, month: number, day: number): boolean {
  const nthSunday = (m: number, n: number): number => {
    const firstDow = new Date(Date.UTC(year, m, 1)).getUTCDay();
    const firstSunday = ((7 - firstDow) % 7) + 1;
    return firstSunday + (n - 1) * 7;
  };
  const dstStart = nthSunday(2, 2); // 2nd Sunday of March
  const dstEnd = nthSunday(10, 1); // 1st Sunday of November
  if (month < 2 || month > 10) return false;
  if (month > 2 && month < 10) return true;
  if (month === 2) return day >= dstStart;
  return day < dstEnd; // month === 10
}

/** Builds a UTC Date from an Eastern (Montreal) wall-clock time. */
function easternToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): Date {
  const offset = isEasternDst(year, month, day) ? 4 : 5;
  return new Date(Date.UTC(year, month, day, hour + offset, minute));
}

/**
 * Parses a French REM date string such as
 *   "Le dimanche 28 juin 2026, de 5 h 30 à 12 h"
 *   "Le mercredi 1 juillet 2026, de 21 h à 5 h 30"  (overnight window)
 * into start/end Dates. Returns null when the format is unrecognized.
 */
export function parseFrenchInterruptionDate(
  raw: string
): { startDate: Date; endDate: Date } | null {
  const text = collapse(raw).toLowerCase();
  const dayMonthYear = text.match(
    /(\d{1,2})\s+([a-zéèûâî]+)\s+(\d{4})/
  );
  if (!dayMonthYear) return null;

  const day = parseInt(dayMonthYear[1], 10);
  const month = FRENCH_MONTHS[dayMonthYear[2]];
  const year = parseInt(dayMonthYear[3], 10);
  if (month === undefined) return null;

  const times = text.match(
    /de\s+(\d{1,2})\s*h\s*(\d{0,2})\s+à\s+(\d{1,2})\s*h\s*(\d{0,2})/
  );

  if (!times) {
    // No time range: treat as the full day.
    const startDate = easternToUtc(year, month, day, 0, 0);
    const endDate = easternToUtc(year, month, day, 23, 59);
    return { startDate, endDate };
  }

  const startHour = parseInt(times[1], 10);
  const startMin = times[2] ? parseInt(times[2], 10) : 0;
  const endHour = parseInt(times[3], 10);
  const endMin = times[4] ? parseInt(times[4], 10) : 0;

  const startDate = easternToUtc(year, month, day, startHour, startMin);
  let endDate = easternToUtc(year, month, day, endHour, endMin);
  // Overnight window (e.g. 21 h → 5 h 30): the end is on the next day.
  if (endDate.getTime() <= startDate.getTime()) {
    endDate = new Date(endDate.getTime() + 24 * 60 * 60 * 1000);
  }
  return { startDate, endDate };
}

/**
 * Tokenizes the #tab-interruption panel into ordered text nodes, each tagged with
 * the nearest `live-network-status__*` class (or null), then groups them into entries.
 * A new entry starts at each `trip-stations` node.
 */
function parseEntries(html: string): RawEntry[] {
  const panelStart = html.indexOf('id="tab-interruption"');
  if (panelStart === -1) return [];
  // `id=` and `class=` share the same opening <div> tag, so start looking for the
  // next sibling panel only after this panel's opening tag closes.
  const contentStart = html.indexOf(">", panelStart) + 1;
  const after = html.indexOf(
    'class="live-network-status__tab-content"',
    contentStart
  );
  const panelRaw = html.slice(
    contentStart,
    after === -1 ? html.length : after
  );
  // Drop inline SVGs (icons) whose text would otherwise pollute the tokens.
  const panel = panelRaw.replace(/<svg[\s\S]*?<\/svg>/g, " ");

  type Token = { cls: string | null; text: string };
  const tokens: Token[] = [];
  const parts = panel.split(/(<[^>]+>)/);
  let cls: string | null = null;
  for (const part of parts) {
    if (part.startsWith("<")) {
      const m = part.match(/class="(live-network-status__[a-z-]+)"/);
      if (m) cls = m[1];
      if (part.startsWith("</")) cls = null;
      continue;
    }
    const text = collapse(part);
    if (text) tokens.push({ cls, text });
  }

  const entries: RawEntry[] = [];
  let current: RawEntry | null = null;
  let expectDate = false;
  for (const { cls: c, text } of tokens) {
    if (c === "live-network-status__trip-stations") {
      current = { stations: text, dateRaw: "", details: "" };
      entries.push(current);
      expectDate = false;
      continue;
    }
    if (!current) continue;
    if (c === "live-network-status__trip-title") {
      // Labels like "Date :" / "Date:" tell us the next bare text node is the date.
      expectDate = /^date/i.test(text);
      continue;
    }
    if (expectDate && c === null) {
      current.dateRaw = current.dateRaw ? `${current.dateRaw} ${text}` : text;
      continue;
    }
    if (c === "live-network-status__trip-details-text" && !current.details) {
      current.details = text;
    }
  }
  return entries.filter((e) => e.dateRaw);
}

function externalIdFor(startDate: Date, stations: string): string {
  return createHash("sha256")
    .update(`${startDate.toISOString()}|${stations.toLowerCase()}`)
    .digest("hex")
    .slice(0, 16);
}

async function fetchPage(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (le-rem-est-en-panne.ca bot)" },
    // Always hit the live page; never serve a cached snapshot.
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  return res.text();
}

/**
 * Scrapes the planned interruptions from the REM status page (FR + EN) and returns
 * them as bilingual maintenance candidates. FR is the source of truth for dates and
 * entry order; EN content is matched positionally and falls back to FR when missing.
 */
export async function scrapeRemMaintenances(): Promise<ScrapedMaintenance[]> {
  const [htmlFr, htmlEn] = await Promise.all([
    fetchPage(REM_STATUS_URL_FR),
    fetchPage(REM_STATUS_URL_EN),
  ]);

  const entriesFr = parseEntries(htmlFr);
  const entriesEn = parseEntries(htmlEn);

  const results: ScrapedMaintenance[] = [];
  for (let i = 0; i < entriesFr.length; i++) {
    const fr = entriesFr[i];
    const en = entriesEn[i];
    const dates = parseFrenchInterruptionDate(fr.dateRaw);
    if (!dates) continue;

    results.push({
      externalId: externalIdFor(dates.startDate, fr.stations),
      title: {
        fr: fr.stations || "Interruption planifiée",
        en: en?.stations || fr.stations || "Planned interruption",
      },
      description: {
        fr: fr.details || fr.dateRaw,
        en: en?.details || fr.details || fr.dateRaw,
      },
      startDate: dates.startDate,
      endDate: dates.endDate,
    });
  }
  return results;
}

/** Firestore `source` tag for maintenances created by this scraper. */
export const REM_SCRAPE_SOURCE = "rem-scrape";

/**
 * Scrapes the REM status page and upserts the planned interruptions into the
 * `maintenances` collection. Entries are deduplicated by `externalId` and tagged with
 * `source: REM_SCRAPE_SOURCE`, so manually-created maintenances are never touched.
 */
export async function syncRemMaintenances(
  db: Firestore
): Promise<{ added: number; skipped: number }> {
  const scraped = await scrapeRemMaintenances();
  if (scraped.length === 0) return { added: 0, skipped: 0 };

  // Single-field query (no composite index required).
  const existingSnap = await db
    .collection(COLLECTIONS.MAINTENANCES)
    .where("source", "==", REM_SCRAPE_SOURCE)
    .get();
  const existingIds = new Set<string>(
    existingSnap.docs.map((doc) => doc.data().externalId).filter(Boolean)
  );

  let added = 0;
  let skipped = 0;
  for (const item of scraped) {
    if (existingIds.has(item.externalId)) {
      skipped++;
      continue;
    }
    await db.collection(COLLECTIONS.MAINTENANCES).add({
      title: item.title,
      description: item.description,
      affectedSections: [],
      affectedStations: [],
      startDate: item.startDate,
      endDate: item.endDate,
      isActive: false,
      source: REM_SCRAPE_SOURCE,
      externalId: item.externalId,
      createdAt: FieldValue.serverTimestamp(),
    });
    existingIds.add(item.externalId);
    added++;
    console.warn(
      `[REM Scrape] Added maintenance externalId=${item.externalId} ` +
        `start=${item.startDate.toISOString()} title="${item.title.fr}"`
    );
  }
  return { added, skipped };
}

/** Calendar day (YYYY-MM-DD) in Montreal time, used as the daily-run key. */
function montrealDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Montreal",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Runs {@link syncRemMaintenances} at most once per Montreal calendar day. A marker
 * (`lastRemScrapeDate`) is stored on `status/current`; the scrape only runs on the first
 * invocation of each new day. Safe to call from a high-frequency cron (e.g. Agora RSS).
 */
export async function maybeRunDailyRemScrape(
  db: Firestore
): Promise<{ ran: boolean; added?: number; skipped?: number }> {
  const today = montrealDateKey(new Date());
  const statusRef = db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID);
  const snap = await statusRef.get();
  if (snap.data()?.lastRemScrapeDate === today) {
    return { ran: false };
  }

  const result = await syncRemMaintenances(db);
  await statusRef.set(
    {
      lastRemScrapeDate: today,
      lastRemScrapeAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  return { ran: true, ...result };
}
