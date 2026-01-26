import stationsData from "../../data/rem-stations.json";
import type { Station, Section, BranchInfo, Locale } from "./types";

export const stations: Station[] = stationsData.stations as Station[];
export const sections: Section[] = stationsData.sections as Section[];
export const branches: BranchInfo[] = stationsData.branches as BranchInfo[];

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

export function getBranchById(id: string): BranchInfo | undefined {
  return branches.find((b) => b.id === id);
}

export function getBranchName(id: string, locale: Locale): string {
  const branch = getBranchById(id);
  return branch ? branch.name[locale] : id;
}

export function getStationsByBranch(branchId: string): Station[] {
  return stations
    .filter((s) => s.branch === branchId)
    .sort((a, b) => a.order - b.order);
}

/**
 * Sort sections by station order on the line
 * Sections are ordered by the minimum order of their fromStation and toStation
 */
/**
 * Find all sections between two stations (inclusive)
 * Returns sections that are on the path between station1 and station2
 */
export function getSectionsBetweenStations(
  station1Id: string,
  station2Id: string
): string[] {
  const station1 = getStationById(station1Id);
  const station2 = getStationById(station2Id);

  if (!station1 || !station2) {
    return [];
  }

  // Determine the order range (handle both directions)
  const minOrder = Math.min(station1.order, station2.order);
  const maxOrder = Math.max(station1.order, station2.order);

  // Find all sections where both stations are within the order range
  // OR where one station is at the boundary and the other is within
  const sectionsBetween: string[] = [];

  for (const section of sections) {
    const fromStation = getStationById(section.fromStation);
    const toStation = getStationById(section.toStation);

    if (!fromStation || !toStation) continue;

    const fromOrder = fromStation.order;
    const toOrder = toStation.order;

    // Check if this section is between the two stations
    // Both stations must be within [minOrder, maxOrder] inclusive
    // OR one station is at the boundary (minOrder or maxOrder) and the other is within
    const fromInRange = fromOrder >= minOrder && fromOrder <= maxOrder;
    const toInRange = toOrder >= minOrder && toOrder <= maxOrder;
    const fromAtBoundary = fromOrder === minOrder || fromOrder === maxOrder;
    const toAtBoundary = toOrder === minOrder || toOrder === maxOrder;

    if (
      (fromInRange && toInRange) ||
      (fromAtBoundary && toInRange) ||
      (toAtBoundary && fromInRange) ||
      (fromAtBoundary && toAtBoundary)
    ) {
      sectionsBetween.push(section.id);
    }
  }

  return sectionsBetween;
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
    
    // Get the minimum order for each section
    const orderA = Math.min(
      stationA1?.order ?? 999,
      stationA2?.order ?? 999
    );
    const orderB = Math.min(
      stationB1?.order ?? 999,
      stationB2?.order ?? 999
    );
    
    // First sort by branch, then by order
    if (sectionA.branch !== sectionB.branch) {
      // Order branches: sud, tronc, ouest, deux-montagnes
      const branchOrder: Record<string, number> = {
        sud: 1,
        tronc: 2,
        ouest: 3,
        "deux-montagnes": 4,
      };
      return (branchOrder[sectionA.branch] ?? 99) - (branchOrder[sectionB.branch] ?? 99);
    }
    
    return orderA - orderB;
  });
}
