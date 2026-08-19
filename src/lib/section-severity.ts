import type { IncidentType } from "./types";

/** Display severity of an incident type, highest wins. */
const SEVERITY_RANK: Partial<Record<IncidentType, number>> = {
  maintenance: 0,
  perturbation: 1,
  reprise_graduelle: 1,
  deviation: 2,
  panne: 3,
};

/**
 * Build the worst active severity per section id from a set of active
 * incidents/maintenances, so the UI can tell an interruption (panne) from a
 * slowdown (perturbation) on overlapping sections.
 */
export function computeSectionSeverity(
  entries: { affectedSections: string[]; type: IncidentType }[]
): Record<string, IncidentType> {
  const result: Record<string, IncidentType> = {};
  for (const entry of entries) {
    const rank = SEVERITY_RANK[entry.type];
    if (rank === undefined) continue; // reprise etc. carry no severity
    for (const sectionId of entry.affectedSections) {
      const current = result[sectionId];
      if (
        current === undefined ||
        rank > (SEVERITY_RANK[current] ?? -1)
      ) {
        result[sectionId] = entry.type;
      }
    }
  }
  return result;
}
