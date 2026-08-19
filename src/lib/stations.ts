import stationsData from "../../data/rem-stations.json";
import type { Station, Section, LineInfo, Line, Locale } from "./types";

export const stations: Station[] = stationsData.stations as Station[];
export const sections: Section[] = stationsData.sections as Section[];
export const lines: LineInfo[] = stationsData.lines as LineInfo[];

const LINE_ORDER: Record<Line, number> = { a1: 1, a3: 2, a4: 3 };

export function getStationById(id: string): Station | undefined {
  return stations.find((s) => s.id === id);
}

export function getStationName(id: string, locale: Locale): string {
  const station = getStationById(id);
  return station ? station.name[locale] : id;
}

export function getSectionById(id: string): Section | undefined {
  return sections.find((s) => s.id === id);
}

export function getSectionLabel(sectionId: string, locale: Locale): string {
  const section = getSectionById(sectionId);
  if (!section) return sectionId;

  const from = getStationName(section.fromStation, locale);
  const to = getStationName(section.toStation, locale);

  return `${from} - ${to}`;
}

export function getLineById(id: string): LineInfo | undefined {
  return lines.find((l) => l.id === id);
}

export function getLineName(id: string, locale: Locale): string {
  const line = getLineById(id);
  return line ? line.name[locale] : id;
}

export function getStationsByLine(lineId: Line): Station[] {
  return stations
    .filter((s) => s.lines.includes(lineId))
    .sort((a, b) => a.order - b.order);
}

/** Lines covered by the given section ids, deduped and sorted A1, A3, A4. */
export function getLinesForSections(sectionIds: string[]): Line[] {
  const set = new Set<Line>();
  for (const id of sectionIds) {
    const section = getSectionById(id);
    if (!section) continue;
    for (const l of section.lines) set.add(l);
  }
  return [...set].sort((a, b) => LINE_ORDER[a] - LINE_ORDER[b]);
}

/** True if the item has no `opensAt` or its opening timestamp has passed. */
export function isOpen(item: { opensAt?: string }, now: Date = new Date()): boolean {
  if (!item.opensAt) return true;
  return new Date(item.opensAt).getTime() <= now.getTime();
}

export function activeStations(now?: Date): Station[] {
  return stations.filter((s) => isOpen(s, now));
}

export function activeSections(now?: Date): Section[] {
  return sections.filter((s) => isOpen(s, now));
}

export function activeLines(now?: Date): LineInfo[] {
  return lines.filter((l) => isOpen(l, now));
}

/**
 * Find all sections between two stations (inclusive) on a line they share.
 * Filters by line first so a request "Bois-Franc → Anse-à-l'Orme" only returns
 * A3 sections, not A4. If the two stations share no line (e.g. Côte-de-Liesse
 * → Brossard), the path is routed through a junction station — one that shares
 * a line with each endpoint (in practice Gare Centrale) — and the sections of
 * both legs are returned. Returns [] when no such junction exists.
 */
export function getSectionsBetweenStations(
  station1Id: string,
  station2Id: string,
  visited: Set<string> = new Set()
): string[] {
  const station1 = getStationById(station1Id);
  const station2 = getStationById(station2Id);

  if (!station1 || !station2) {
    return [];
  }

  const commonLines = station1.lines.filter((l) => station2.lines.includes(l));
  if (commonLines.length === 0) {
    // No shared line: route through a junction station connected to both
    // endpoints (e.g. Gare Centrale, which serves a1, a3 and a4).
    const key = [station1Id, station2Id].sort().join("|");
    if (visited.has(key)) return [];
    visited.add(key);

    const junction = stations
      .filter(
        (s) =>
          s.id !== station1Id &&
          s.id !== station2Id &&
          s.lines.some((l) => station1.lines.includes(l)) &&
          s.lines.some((l) => station2.lines.includes(l))
      )
      .sort((a, b) => a.order - b.order)[0];

    if (!junction) return [];

    return [
      ...new Set([
        ...getSectionsBetweenStations(station1Id, junction.id, visited),
        ...getSectionsBetweenStations(junction.id, station2Id, visited),
      ]),
    ];
  }

  const minOrder = Math.min(station1.order, station2.order);
  const maxOrder = Math.max(station1.order, station2.order);

  const result = new Set<string>();
  for (const section of sections) {
    if (!section.lines.some((l) => commonLines.includes(l))) continue;

    const fromStation = getStationById(section.fromStation);
    const toStation = getStationById(section.toStation);
    if (!fromStation || !toStation) continue;

    const fromOrder = fromStation.order;
    const toOrder = toStation.order;

    if (
      fromOrder >= minOrder &&
      fromOrder <= maxOrder &&
      toOrder >= minOrder &&
      toOrder <= maxOrder
    ) {
      result.add(section.id);
    }
  }

  return [...result];
}

export function sortSectionsByOrder(sectionIds: string[]): string[] {
  return sectionIds.sort((a, b) => {
    const sectionA = getSectionById(a);
    const sectionB = getSectionById(b);

    if (!sectionA || !sectionB) return 0;

    const stationA1 = getStationById(sectionA.fromStation);
    const stationA2 = getStationById(sectionA.toStation);
    const stationB1 = getStationById(sectionB.fromStation);
    const stationB2 = getStationById(sectionB.toStation);

    const orderA = Math.min(
      stationA1?.order ?? 999,
      stationA2?.order ?? 999
    );
    const orderB = Math.min(
      stationB1?.order ?? 999,
      stationB2?.order ?? 999
    );

    const lineA = sectionA.lines[0];
    const lineB = sectionB.lines[0];
    if (lineA !== lineB) {
      return (LINE_ORDER[lineA] ?? 99) - (LINE_ORDER[lineB] ?? 99);
    }

    return orderA - orderB;
  });
}
