import { describe, it, expect } from "vitest";
import {
  classifyLiveIncidentType,
  isInformationalAdvisory,
  parseLiveIncidents,
} from "./rem-live-status-scraper";

// ── Informational advisory filtering ─────────────────────────────────────────

describe("isInformationalAdvisory", () => {
  const advisoryDetails =
    "REM: En raison de la forte affluence observée pendant la rentrée scolaire, " +
    "la station Édouard-Montpetit connaît un achalandage élevé entre 7h45 et 8h30. " +
    "Les temps de déplacement à l'intérieur de la station peuvent être plus longs " +
    "durant cette période. Merci de prévoir vos déplacements en conséquence.";

  it("flags the back-to-school crowding advisory despite its 'Perturbation' label", () => {
    expect(isInformationalAdvisory("Perturbation", advisoryDetails)).toBe(true);
  });

  it("flags advisories with only partial info wording", () => {
    expect(isInformationalAdvisory("Info", "Achalandage élevé à Central Station.")).toBe(true);
  });

  it("does not flag a real disruption message", () => {
    expect(
      isInformationalAdvisory("Panne", "Service interrompu entre McGill et Édouard-Montpetit.")
    ).toBe(false);
  });

  it("does not flag a crowding notice that also announces an interruption", () => {
    const details =
      "En raison de la forte affluence, le service est interrompu entre McGill et Canora.";
    expect(isInformationalAdvisory("Perturbation", details)).toBe(false);
  });

  it("does not flag unrelated messages", () => {
    expect(isInformationalAdvisory("Perturbation", "Ralentissement près de Canora.")).toBe(false);
  });
});

// ── Incident type classification ─────────────────────────────────────────────

describe("classifyLiveIncidentType", () => {
  it("classifies a delayed service class as perturbation", () => {
    expect(classifyLiveIncidentType("service_delayed", "Perturbation")).toBe("perturbation");
  });

  it("detects perturbation from slowdown wording in the details", () => {
    expect(classifyLiveIncidentType("", "Info", "Ralentissement près de Canora.")).toBe(
      "perturbation"
    );
  });

  it("returns null for unknown classes/labels (informational notice)", () => {
    expect(classifyLiveIncidentType("service_info", "Info")).toBeNull();
  });

  it("returns null for a parking notice with no disruption keyword", () => {
    const details =
      "Vous stationnez habituellement votre véhicule à Brossard pour prendre le REM? " +
      "Sachez que le stationnement Chevrier est également accessible gratuitement lundi et mardi " +
      "afin de simplifier les trajets entre la Rive-Sud et Montréal pendant la tenue de l'UCI.";
    expect(classifyLiveIncidentType("service_info", "Info", details)).toBeNull();
  });

  it("detects panne from status class", () => {
    expect(classifyLiveIncidentType("service_interrupted", "Panne")).toBe("panne");
  });

  it("detects maintenance from details when label is generic", () => {
    expect(
      classifyLiveIncidentType("service_delayed", "Perturbation", "Travaux planifiés cette nuit.")
    ).toBe("maintenance");
  });
});

// ── Panel parsing ────────────────────────────────────────────────────────────

describe("parseLiveIncidents", () => {
  it("returns null when the service panel is missing", () => {
    expect(parseLiveIncidents("<html><body>no panel</body></html>")).toBeNull();
  });

  it("parses an alert wrapper into a structured incident", () => {
    const html = `
      <div id="tab-service">
        <div class="live-network-status__alert-wrapper">
          <div id="live-network-incident--123"
               class="live-network-status__alert-content service_delayed">
            <div class="live-network-status__header-title">Perturbation</div>
            <div class="live-network-status__trip-stations">
              <h4>McGill</h4><h4>Édouard-Montpetit</h4>
            </div>
            <div class="live-network-status__trip-details-text">
              Ralentissement entre <strong>McGill</strong> et Édouard-Montpetit.
            </div>
          </div>
        </div>
      </div>
      <div class="live-network-status__tab-content" id="tab-planned"></div>`;
    const result = parseLiveIncidents(html);
    expect(result).toEqual([
      {
        externalId: "123",
        statusClass: "service_delayed",
        label: "Perturbation",
        stations: ["McGill", "Édouard-Montpetit"],
        details: "Ralentissement entre McGill et Édouard-Montpetit.",
      },
    ]);
  });
});
