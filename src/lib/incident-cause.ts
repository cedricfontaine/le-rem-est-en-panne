import type { IncidentCause } from "./types";

/**
 * Classify the reported cause of an incident from its alert text (REM SMS /
 * scraped status message). Keyword-based, on accent-stripped lowercase text.
 * Falls back to "autre" when the message names no known cause.
 */
export function classifyIncidentCause(text: string): IncidentCause {
  const normalized = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (normalized.includes("materiel roulant")) return "materiel_roulant";
  if (
    normalized.includes("signalisation") ||
    normalized.includes("aiguillage")
  ) {
    return "signalisation";
  }
  if (normalized.includes("porte")) return "portes";
  if (
    normalized.includes("meteo") ||
    normalized.includes("climatique") ||
    normalized.includes("tempete") ||
    normalized.includes("neige") ||
    normalized.includes("verglas") ||
    normalized.includes("canicule")
  ) {
    return "meteo";
  }
  if (
    normalized.includes("alimentation") ||
    normalized.includes("panne de courant") ||
    normalized.includes("panne electrique")
  ) {
    return "alimentation";
  }
  return "autre";
}
