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
