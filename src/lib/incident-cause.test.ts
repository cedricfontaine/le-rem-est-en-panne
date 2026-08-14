import { describe, it, expect } from "vitest";
import { classifyIncidentCause } from "./incident-cause";

describe("classifyIncidentCause", () => {
  it("falls back to autre when no known cause is named", () => {
    expect(classifyIncidentCause("REM: Interruption service. Reprise indéterminée.")).toBe("autre");
    expect(classifyIncidentCause("REM: Reprise graduelle ensemble du réseau.")).toBe("autre");
  });

  it("detects materiel_roulant", () => {
    expect(classifyIncidentCause("REM: Ralentissement service. Problème matériel roulant.")).toBe("materiel_roulant");
    expect(classifyIncidentCause("REM: Ralentissement service. Nombre de voitures limité.")).toBe("materiel_roulant");
  });

  it("detects signalisation including aiguillage", () => {
    expect(classifyIncidentCause("REM: Problème de signalisation.")).toBe("signalisation");
    expect(classifyIncidentCause("REM: Problème d'aiguillage.")).toBe("signalisation");
  });

  it("detects portes", () => {
    expect(classifyIncidentCause("REM: Problème de porte à bord.")).toBe("portes");
  });

  it("detects meteo", () => {
    expect(classifyIncidentCause("REM: Ralentissement. Conditions climatiques.")).toBe("meteo");
    expect(classifyIncidentCause("REM: Interruption. Verglas.")).toBe("meteo");
  });

  it("detects alimentation including caténaire", () => {
    expect(classifyIncidentCause("REM: Interruption. Panne de courant.")).toBe("alimentation");
    expect(classifyIncidentCause("REM: Interruption. Problème de caténaire.")).toBe("alimentation");
    expect(classifyIncidentCause("REM: Interruption. Alimentation électrique interrompue.")).toBe("alimentation");
  });

  it("detects equipement (bris d'équipement)", () => {
    expect(classifyIncidentCause("REM: Interruption service. Bris équipement.")).toBe("equipement");
  });

  it("detects technique (problème technique)", () => {
    expect(classifyIncidentCause("REM: Ralentissement service. Problème technique.")).toBe("technique");
  });

  it("detects externe (interventions et intrusions)", () => {
    expect(classifyIncidentCause("REM: Interruption service. Interv services urgence.")).toBe("externe");
    expect(classifyIncidentCause("REM: Interruption. Intervention des services d'urgence.")).toBe("externe");
    expect(classifyIncidentCause("REM: Aucun arrêt. Dégagement fumée.")).toBe("externe");
    expect(classifyIncidentCause("REM: Interruption. Objet sur la voie.")).toBe("externe");
    expect(classifyIncidentCause("REM: Interruption. Véhicule sur la voie.")).toBe("externe");
    expect(classifyIncidentCause("REM: Aucun arrêt. Cause externe.")).toBe("externe");
  });

  it("is accent- and case-insensitive", () => {
    expect(classifyIncidentCause("REM: PANNE — Problème Matériel Roulant.")).toBe("materiel_roulant");
  });

  it("prefers a specific physical cause over generic technique or externe", () => {
    expect(
      classifyIncidentCause("REM: Interruption. Problème matériel roulant. Interv services urgence.")
    ).toBe("materiel_roulant");
  });
});
