import { describe, it, expect } from "vitest";
import { announcedResumptionDue, getMostRecentRemClosure } from "./auto-resolve-closed-day";

// Toronto-local helpers: build a Date from ET wall clock (works for both EST/EDT).
const etDate = (isoLocal: string) => new Date(`${isoLocal}-05:00`); // EST (winter)

describe("announcedResumptionDue", () => {
  // Incident du cas réel : SMS reçu le 29 août à 05:31 (EDT, UTC-4),
  // "Reprise prevue: 07h30".
  const incidentTs = new Date("2026-08-29T05:31:58-04:00").getTime();

  it("returns null before the announced resumption + 30 min grace", () => {
    const now = new Date("2026-08-29T07:45:00-04:00"); // 07:30 + 15 min
    expect(announcedResumptionDue("07h30", incidentTs, now)).toBeNull();
  });

  it("returns the announced resumption instant once grace has passed", () => {
    const now = new Date("2026-08-29T08:05:00-04:00"); // 07:30 + 35 min
    const result = announcedResumptionDue("07h30", incidentTs, now);
    expect(result).not.toBeNull();
    expect(result!.toISOString()).toBe("2026-08-29T11:30:00.000Z"); // 07:30 EDT
  });

  it("resolves exactly at resumption + 30 min", () => {
    const now = new Date("2026-08-29T08:00:00-04:00"); // 07:30 + 30 min
    const result = announcedResumptionDue("07h30", incidentTs, now);
    expect(result).not.toBeNull();
  });

  it("rolls to the next day when the announced time precedes the incident start", () => {
    // Panne à 22:00 annonçant une reprise à 05:30 → reprise le lendemain 05:30.
    const nightTs = new Date("2026-08-29T22:00:00-04:00").getTime();
    const now = new Date("2026-08-30T06:10:00-04:00"); // lendemain 05:30 + 40 min
    const result = announcedResumptionDue("05h30", nightTs, now);
    expect(result).not.toBeNull();
    expect(result!.toISOString()).toBe("2026-08-30T09:30:00.000Z"); // 05:30 EDT
  });

  it("returns null when the resumption is still upcoming", () => {
    const now = new Date("2026-08-29T06:00:00-04:00");
    expect(announcedResumptionDue("07h30", incidentTs, now)).toBeNull();
  });

  it("returns null for missing or invalid resumptionTime", () => {
    const now = new Date("2026-08-29T12:00:00-04:00");
    expect(announcedResumptionDue(null, incidentTs, now)).toBeNull();
    expect(announcedResumptionDue(undefined, incidentTs, now)).toBeNull();
    expect(announcedResumptionDue("garbage", incidentTs, now)).toBeNull();
    expect(announcedResumptionDue("25h00", incidentTs, now)).toBeNull();
  });

  it("returns null for a zero incident timestamp", () => {
    const now = new Date("2026-08-29T12:00:00-04:00");
    expect(announcedResumptionDue("07h30", 0, now)).toBeNull();
  });

  it("handles EST (winter, UTC-5) correctly", () => {
    const winterTs = etDate("2026-01-15T06:00").getTime();
    const now = etDate("2026-01-15T08:35"); // 08:00 + 35 min
    const result = announcedResumptionDue("08h00", winterTs, now);
    expect(result).not.toBeNull();
    expect(result!.toISOString()).toBe("2026-01-15T13:00:00.000Z"); // 08:00 EST
  });

  it("graceMs=0 (maintenance) resolves exactly at the announced time", () => {
    const atResumption = new Date("2026-08-29T07:30:00-04:00");
    expect(
      announcedResumptionDue("07h30", incidentTs, atResumption, 0)?.toISOString(),
    ).toBe("2026-08-29T11:30:00.000Z");

    const beforeResumption = new Date("2026-08-29T07:29:00-04:00");
    expect(announcedResumptionDue("07h30", incidentTs, beforeResumption, 0)).toBeNull();
  });
});

describe("getMostRecentRemClosure (regression)", () => {
  it("still resolves the most recent 01:00 ET closure", () => {
    expect(getMostRecentRemClosure(new Date("2026-08-29T12:00:00-04:00")).toISOString()).toBe(
      "2026-08-29T05:00:00.000Z",
    );
  });
});
