import type { IncidentType } from "./types";
import { stations, sections } from "./stations";

interface ParsedSMS {
  type: IncidentType;
  description: string;
  affectedStations: string[];
  affectedSections: string[];
}

// Keywords to detect incident type
const PANNE_KEYWORDS = [
  "panne",
  "arrêt",
  "arret",
  "interruption",
  "hors service",
  "interrompu",
  "fermé",
  "ferme",
];

const PERTURBATION_KEYWORDS = [
  "retard",
  "perturbation",
  "ralentissement",
  "délai",
  "delai",
  "attente",
];

const REPRISE_KEYWORDS = [
  "reprise",
  "rétabli",
  "retabli",
  "normal",
  "terminé",
  "termine",
  "résolu",
  "resolu",
];

export function parseSMS(message: string): ParsedSMS {
  const lowerMessage = message.toLowerCase();

  // Detect incident type
  let type: IncidentType = "perturbation";

  if (REPRISE_KEYWORDS.some((kw) => lowerMessage.includes(kw))) {
    type = "reprise";
  } else if (PANNE_KEYWORDS.some((kw) => lowerMessage.includes(kw))) {
    type = "panne";
  } else if (PERTURBATION_KEYWORDS.some((kw) => lowerMessage.includes(kw))) {
    type = "perturbation";
  }

  // Detect affected stations
  const affectedStations: string[] = [];
  for (const station of stations) {
    const nameFr = station.name.fr.toLowerCase();
    const nameEn = station.name.en.toLowerCase();
    if (lowerMessage.includes(nameFr) || lowerMessage.includes(nameEn)) {
      affectedStations.push(station.id);
    }
  }

  // Detect affected sections based on stations found
  const affectedSections: string[] = [];

  // If we found stations, find sections that connect them
  if (affectedStations.length >= 2) {
    for (const section of sections) {
      if (
        affectedStations.includes(section.fromStation) ||
        affectedStations.includes(section.toStation)
      ) {
        affectedSections.push(section.id);
      }
    }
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

  // Check for branch mentions
  const branchKeywords: Record<string, string[]> = {
    sud: ["rive-sud", "rive sud", "brossard", "south shore"],
    ouest: ["ouest", "west", "aéroport", "aeroport", "yul", "airport"],
    "deux-montagnes": ["deux-montagnes", "deux montagnes"],
    tronc: ["centre-ville", "downtown", "gare centrale", "central station"],
  };

  for (const [branch, keywords] of Object.entries(branchKeywords)) {
    if (keywords.some((kw) => lowerMessage.includes(kw))) {
      // Add all sections of this branch if not already affected
      for (const section of sections) {
        if (
          section.branch === branch &&
          !affectedSections.includes(section.id)
        ) {
          affectedSections.push(section.id);
        }
      }
    }
  }

  return {
    type,
    description: message.trim(),
    affectedStations,
    affectedSections,
  };
}

export function detectIncidentResolution(message: string): boolean {
  const lowerMessage = message.toLowerCase();
  return REPRISE_KEYWORDS.some((kw) => lowerMessage.includes(kw));
}
