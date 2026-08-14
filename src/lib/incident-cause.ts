import type { IncidentCause } from "./types";

/** Keyword sets per cause, matched on accent-stripped lowercase text.
 * Order matters: the first matching set wins, so specific physical causes
 * are checked before the generic ("technique") and external catch-alls. */
const CAUSE_KEYWORDS: [IncidentCause, string[]][] = [
  ["materiel_roulant", ["materiel roulant", "voitures limite", "voiture limite"]],
  ["signalisation", ["signalisation", "aiguillage", "signal"]],
  ["portes", ["porte"]],
  [
    "meteo",
    ["meteo", "climatique", "tempete", "neige", "verglas", "canicule", "chaleur"],
  ],
  [
    "alimentation",
    ["alimentation", "catenaire", "panne de courant", "panne electrique", "electrique"],
  ],
  ["equipement", ["bris equipement", "equipement"]],
  ["technique", ["probleme technique", "technique"]],
  [
    "externe",
    [
      "services urgence",
      "services d'urgence",
      "fumee",
      "objet sur la voie",
      "vehicule",
      "colis",
      "cause externe",
      "personne sur",
      "intrus",
    ],
  ],
];

/**
 * Classify the reported cause of an incident from its alert text (REM SMS /
 * scraped status message). Keyword-based, on accent-stripped lowercase text.
 * Falls back to "autre" when the message names no known cause.
 */
export function classifyIncidentCause(text: string): IncidentCause {
  const normalized = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

  for (const [cause, keywords] of CAUSE_KEYWORDS) {
    if (keywords.some((kw) => normalized.includes(kw))) return cause;
  }
  return "autre";
}
