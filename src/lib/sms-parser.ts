import type { IncidentType, Line } from "./types";
import { stripUnsubscribeSuffix } from "./format";
import { stations, sections, getSectionsBetweenStations } from "./stations";

interface ParsedSMS {
  type: IncidentType | "ignore";
  description: string;
  affectedStations: string[];
  affectedSections: string[];
  resumptionTime: string | null;
  /** Announced future start of the interruption ("dès 23h30"), e.g. "23h30". */
  futureStartTime: string | null;
}

// Messages to ignore (subscription, unsubscription, etc.)
// Use full phrases to avoid false positives
const IGNORE_KEYWORDS = [
  "confirmons votre abonnement",
  "subscription confirmed",
  "textez modifier",
  "textez arret",
  "text stop",
  "text modify",
  "pour vous desabonner",  // More specific: "ARRET pour vous desabonner"
  "pour vous désabonner",
  "unsubscribe",
  "preferences",
];

// Keywords to detect incident type
const PANNE_KEYWORDS = [
  "panne",
  "arrêt",
  "arret",
  "interruption service",
  "interruption de service",
  "hors service",
  "interrompu",
  "fermé",
  "ferme",
];

const PERTURBATION_KEYWORDS = [
  "ralentissement",  // Most common in REM messages
  "retard",
  "perturbation",
  "délai",
  "delai",
  "attente",
];

// "Travaux planifiés" = planned/scheduled works, not an unexpected outage.
// Wins over PANNE/PERTURBATION_KEYWORDS even when the same message also says
// "interruption de service" — the "planifié" wording is what tells the user
// this was expected, so it must drive the classification.
const MAINTENANCE_KEYWORDS = [
  "travaux planifi", // matches planifié/planifiés/planifiee (accent-insensitive prefix)
  "maintenance planifi",
  "arrêt planifié",
  "arret planifie",
];

const REPRISE_KEYWORDS = [
  "service normal",  // REM uses "Service normal du REM"
  "reprise du service",
  "reprise graduelle",  // Gradual resumption = end of panne/perturbation
  "rétabli",
  "retabli",
  "terminé",
  "termine",
  "résolu",
  "resolu",
];

// "Reprise indeterminee" = resumption date unknown = ongoing incident, NOT a resolution
// "termine" can false-match inside "indeterminee" -> never treat these as reprise
const NOT_REPRISE_PHRASES = [
  "reprise indeterminee",
  "reprise indéterminée",
  "reprise indeterminée",
  "indeterminee",
  "indéterminée",
  "indeterminée",
];

// "Aucun arret à [station]" = trains bypass a station, service still running
const DEVIATION_PATTERNS = [
  /aucun\s+arr[eê]t/i,
  /pas\s+d[e''']?\s*arr[eê]t/i, // d'arrêt, de arrêt — no space required after apostrophe
];

// Purely informational advisories (back-to-school crowding notices, travel
// guidance) that REM publishes without any actual disruption. Same false
// positive as the live-status scraper: the message starts with "REM:" so it
// looks like an alert, but no disruption keyword is present. Only ignored
// when NO real disruption keyword matches — "ralentissements en raison de la
// forte affluence" is a real perturbation.
const INFO_ADVISORY_KEYWORDS = [
  "forte affluence",
  "achalandage",
  "prévoir vos déplacements",
];

// Pattern to detect "ensemble du reseau" (whole network)
const WHOLE_NETWORK_KEYWORDS = [
  "ensemble du reseau",
  "ensemble du réseau",
  "tout le reseau",
  "tout le réseau",
];

/** Normalize string for accent-insensitive comparison (e.g. "Côte" matches "Cote", "Sœurs" matches "Soeurs") */
function normalizeForMatch(s: string): string {
  return s
    .replace(/[œŒ]/g, (c) => (c === "œ" ? "oe" : "Oe")) // ligatures not handled by NFD
    .replace(/[æÆ]/g, (c) => (c === "æ" ? "ae" : "Ae"))
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

export function parseSMS(message: string): ParsedSMS {
  const lowerMessage = message.toLowerCase();

  // "ARRET pour vous désabonner" contains "arret" (a PANNE_KEYWORD) but is actually
  // an unsubscribe message. Don't let bare arret/arrêt trigger isREMAlert in that context.
  const hasUnsubscribePhrase =
    lowerMessage.includes("pour vous desabonner") ||
    lowerMessage.includes("pour vous désabonner");
  const arretOnlyInUnsubscribe =
    hasUnsubscribePhrase &&
    (lowerMessage.includes("arret") || lowerMessage.includes("arrêt")) &&
    !PANNE_KEYWORDS.filter((kw) => kw !== "arret" && kw !== "arrêt").some((kw) =>
      lowerMessage.includes(kw)
    );

  // Check if this is clearly a REM alert (starts with REM: or contains incident keywords)
  const isREMAlert =
    message.trim().toUpperCase().startsWith("REM:") ||
    (PANNE_KEYWORDS.some((kw) => lowerMessage.includes(kw)) && !arretOnlyInUnsubscribe) ||
    PERTURBATION_KEYWORDS.some((kw) => lowerMessage.includes(kw)) ||
    REPRISE_KEYWORDS.some((kw) => lowerMessage.includes(kw)) ||
    MAINTENANCE_KEYWORDS.some((kw) => lowerMessage.includes(kw)) ||
    DEVIATION_PATTERNS.some((p) => p.test(message));

  // Check if message contains ignore keywords
  const hasIgnoreKeywords = IGNORE_KEYWORDS.some((kw) => lowerMessage.includes(kw));

  // Only ignore if:
  // 1. It's NOT a REM alert (no incident keywords)
  // 2. AND it contains ignore keywords
  // This prevents ignoring real alerts that contain unsubscribe links at the end
  if (!isREMAlert && hasIgnoreKeywords) {
    return {
      type: "ignore",
      description: message.trim(),
      affectedStations: [],
      affectedSections: [],
      resumptionTime: null,
      futureStartTime: null,
    };
  }

  // Purely informational advisories (e.g. "forte affluence... achalandage
  // élevé... prévoir vos déplacements") are not incidents even though they
  // start with "REM:". Only ignore when no real disruption keyword matches.
  const isAdvisoryOnly =
    INFO_ADVISORY_KEYWORDS.some((kw) => lowerMessage.includes(kw)) &&
    !PANNE_KEYWORDS.some((kw) => lowerMessage.includes(kw)) &&
    !PERTURBATION_KEYWORDS.some((kw) => lowerMessage.includes(kw)) &&
    !MAINTENANCE_KEYWORDS.some((kw) => lowerMessage.includes(kw)) &&
    !REPRISE_KEYWORDS.some((kw) => lowerMessage.includes(kw)) &&
    !DEVIATION_PATTERNS.some((p) => p.test(message));

  if (isAdvisoryOnly) {
    return {
      type: "ignore",
      description: message.trim(),
      affectedStations: [],
      affectedSections: [],
      resumptionTime: null,
      futureStartTime: null,
    };
  }

  // If it's a REM alert, process it even if it contains unsubscribe links

  // Detect incident type - order matters!
  // "Reprise indeterminee" = ongoing incident, not a resolution -> never treat as reprise
  const isNotReprise = NOT_REPRISE_PHRASES.some((phrase) =>
    normalizeForMatch(message).includes(normalizeForMatch(phrase))
  );

  let type: IncidentType | null = null;

  if (
    !isNotReprise &&
    REPRISE_KEYWORDS.some((kw) => lowerMessage.includes(kw))
  ) {
    type = lowerMessage.includes("reprise graduelle")
      ? "reprise_graduelle"
      : "reprise";
  } else if (DEVIATION_PATTERNS.some((p) => p.test(message))) {
    type = "deviation";
  } else if (MAINTENANCE_KEYWORDS.some((kw) => lowerMessage.includes(kw))) {
    type = "maintenance";
  } else if (PANNE_KEYWORDS.some((kw) => lowerMessage.includes(kw))) {
    // "ARRET pour vous desabonner" = unsubscribe, not an outage — don't treat "arret" as panne
    const arretInUnsubscribe =
      (lowerMessage.includes("arret") || lowerMessage.includes("arrêt")) &&
      (lowerMessage.includes("pour vous desabonner") ||
        lowerMessage.includes("pour vous désabonner"));
    const otherPanneMatch = PANNE_KEYWORDS.some(
      (kw) =>
        kw !== "arret" &&
        kw !== "arrêt" &&
        lowerMessage.includes(kw)
    );
    if (!arretInUnsubscribe || otherPanneMatch) {
      type = "panne";
    }
    // else: only "arret" matched and it's in unsubscribe text → no real
    // keyword matched, so the message is ignored below
  } else if (PERTURBATION_KEYWORDS.some((kw) => lowerMessage.includes(kw))) {
    type = "perturbation";
  }

  // A REM alert that matches no classification keyword is informational
  // (parking notices, event guidance...), not a disruption — ignore it
  // instead of storing a bogus perturbation.
  if (type === null) {
    return {
      type: "ignore",
      description: message.trim(),
      affectedStations: [],
      affectedSections: [],
      resumptionTime: null,
      futureStartTime: null,
    };
  }

  // Check if whole network is affected
  const isWholeNetwork = WHOLE_NETWORK_KEYWORDS.some((kw) => lowerMessage.includes(kw));

  // Detect affected stations
  const affectedStations: string[] = [];
  
  // Try to extract stations from "entre X et Y" pattern
  const entrePattern = /entre\s+(.+?)\s+et\s+(.+?)(?:\s+toutes|\s+direction|\.|$)/i;
  const entreMatch = message.match(entrePattern);
  
  if (entreMatch) {
    const station1Name = normalizeForMatch(entreMatch[1].trim());
    const station2Name = normalizeForMatch(entreMatch[2].trim());
    
    // Find matching stations in order (preserve the order from the message)
    // Use accent-insensitive matching so "Cote-de-Liesse" matches "Côte-de-Liesse"
    let station1Id: string | null = null;
    let station2Id: string | null = null;
    
    for (const station of stations) {
      const nameFr = normalizeForMatch(station.name.fr);
      const nameEn = normalizeForMatch(station.name.en);
      
      if (!station1Id && (nameFr.includes(station1Name) || station1Name.includes(nameFr) ||
          nameEn.includes(station1Name) || station1Name.includes(nameEn))) {
        station1Id = station.id;
      }
      if (!station2Id && (nameFr.includes(station2Name) || station2Name.includes(nameFr) ||
          nameEn.includes(station2Name) || station2Name.includes(nameEn))) {
        station2Id = station.id;
      }
    }
    
    // Add stations in the order they appear in the message
    if (station1Id) {
      affectedStations.push(station1Id);
    }
    if (station2Id && station2Id !== station1Id) {
      affectedStations.push(station2Id);
    }
  }
  
  // Fallback: scan for any station names in the message (accent-insensitive)
  if (affectedStations.length === 0) {
    const normalizedMessage = normalizeForMatch(message);
    for (const station of stations) {
      const nameFr = normalizeForMatch(station.name.fr);
      const nameEn = normalizeForMatch(station.name.en);
      if (normalizedMessage.includes(nameFr) || normalizedMessage.includes(nameEn)) {
        affectedStations.push(station.id);
      }
    }
  }

  // Detect affected sections
  const affectedSections: string[] = [];

  // If whole network, add all sections
  if (isWholeNetwork) {
    for (const section of sections) {
      affectedSections.push(section.id);
    }
  } else if (affectedStations.length >= 2) {
    // Find sections between the two stations
    // Use the first two stations found (should be the ones from "entre X et Y")
    const sectionsBetween = getSectionsBetweenStations(
      affectedStations[0],
      affectedStations[1]
    );
    affectedSections.push(...sectionsBetween);
  } else if (affectedStations.length === 1) {
    // Find sections connected to this station
    for (const section of sections) {
      if (
        section.fromStation === affectedStations[0] ||
        section.toStation === affectedStations[0]
      ) {
        affectedSections.push(section.id);
      }
    }
  }

  // Check for line mentions (as fallback, only when no stations were found:
  // station-based sections are authoritative, and a keyword like "brossard"
  // must not drag in a whole branch when "entre X et Y" already resolved)
  if (affectedStations.length === 0) {
    const lineKeywords: Record<Line, string[]> = {
    a1: ["rive-sud", "rive sud", "ligne a1", "brossard"],
    a3: [
      "ligne a3",
      "ouest-de-l'ile",
      "ouest-de-l'île",
      "anse-a-l'orme",
      "anse-à-l'orme",
      "anse a l'orme",
      "kirkland",
      "fairview",
      "des sources",
      "aéroport",
      "aeroport",
      "yul",
      "airport",
    ],
    a4: ["ligne a4", "deux-montagnes", "deux montagnes"],
  };

  for (const [line, keywords] of Object.entries(lineKeywords) as [Line, string[]][]) {
    if (keywords.some((kw) => lowerMessage.includes(kw))) {
      for (const section of sections) {
        if (
          section.lines.includes(line) &&
          !affectedSections.includes(section.id)
        ) {
          affectedSections.push(section.id);
        }
      }
    }
  }
  }

  // Extract expected resumption time, e.g. "Reprise prevue: 09h15"
  const resumptionMatch = message.match(/reprise\s+pr[eé]vue[^:]*?:?\s*(\d{1,2}h\d{2})/i);
  const resumptionTime = resumptionMatch ? resumptionMatch[1] : null;

  // Extract an announced FUTURE start, e.g. "Interruption de service dès
  // 23h30 et jusqu'à fin de service": the interruption hasn't begun when the
  // SMS arrives, so it must start a new incident chain rather than extend the
  // one currently in progress.
  const futureStartMatch = message.match(
    /(?:d[èe]s|à partir d[eu]|a partir d[eu]|à compter d[eu]|a compter d[eu])\s*(?:vers\s*)?(\d{1,2})\s*[h:]\s*(\d{2})\b/i
  );
  const futureStartTime = futureStartMatch
    ? `${futureStartMatch[1]}h${futureStartMatch[2]}`
    : null;

  return {
    type,
    description: stripUnsubscribeSuffix(message.trim()),
    affectedStations,
    affectedSections,
    resumptionTime,
    futureStartTime,
  };
}

/**
 * Whether an announced start time ("23h30") is still in the future at `now`
 * (America/Toronto wall clock). True when the announced time is more than 15
 * minutes ahead and at most 12h ahead — the upper bound guards against SMS
 * received shortly after the announced start (the modulo would otherwise
 * wrap them into "tomorrow").
 */
export function isAnnouncedStartInFuture(
  futureStartTime: string,
  now: Date
): boolean {
  const m = futureStartTime.match(/(\d{1,2})h(\d{2})/);
  if (!m) return false;
  const announcedMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = parseInt(parts.find((p) => p.type === "hour")!.value, 10);
  const minute = parseInt(parts.find((p) => p.type === "minute")!.value, 10);
  const diff = (announcedMin - (hour * 60 + minute) + 1440) % 1440;
  return diff > 15 && diff <= 12 * 60;
}

export function detectIncidentResolution(message: string): boolean {
  const lowerMessage = message.toLowerCase();
  return REPRISE_KEYWORDS.some((kw) => lowerMessage.includes(kw));
}
