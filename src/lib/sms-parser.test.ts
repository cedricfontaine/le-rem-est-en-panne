import { describe, it, expect } from "vitest";
import { parseSMS, isAnnouncedStartInFuture } from "./sms-parser";

// ── Type detection ────────────────────────────────────────────────────────────

describe("parseSMS — type detection", () => {
  it("detects panne from 'panne'", () => {
    const result = parseSMS("REM: Panne sur la ligne A1 entre Brossard et Gare Centrale.");
    expect(result.type).toBe("panne");
  });

  it("detects panne from 'interruption de service'", () => {
    const result = parseSMS("REM: Interruption de service en cours sur la ligne A3.");
    expect(result.type).toBe("panne");
  });

  it("detects panne from 'hors service'", () => {
    const result = parseSMS("REM: Service hors service entre McGill et Canora.");
    expect(result.type).toBe("panne");
  });

  it("detects perturbation from 'ralentissement'", () => {
    const result = parseSMS("REM: Ralentissement sur le réseau en raison d'un incident technique.");
    expect(result.type).toBe("perturbation");
  });

  it("detects perturbation from 'retard'", () => {
    const result = parseSMS("REM: Des retards sont à prévoir sur la ligne A1.");
    expect(result.type).toBe("perturbation");
  });

  it("detects reprise from 'service normal'", () => {
    const result = parseSMS("REM: Service normal du REM est rétabli.");
    expect(result.type).toBe("reprise");
  });

  it("detects reprise from 'reprise du service'", () => {
    const result = parseSMS("REM: Reprise du service sur l'ensemble du réseau.");
    expect(result.type).toBe("reprise");
  });

  it("detects reprise_graduelle from 'reprise graduelle'", () => {
    const result = parseSMS("REM: Reprise graduelle du service entre Brossard et Gare Centrale.");
    expect(result.type).toBe("reprise_graduelle");
  });

  it("detects deviation from 'aucun arrêt'", () => {
    const result = parseSMS("REM: Aucun arrêt à la station Panama ce soir.");
    expect(result.type).toBe("deviation");
  });

  it("detects deviation from 'pas d'arrêt'", () => {
    const result = parseSMS("REM: Pas d'arrêt à Du Quartier en raison de travaux.");
    expect(result.type).toBe("deviation");
  });

  it("ignores a REM alert when no classification keyword matches", () => {
    const result = parseSMS("REM: Incident en cours sur le réseau.");
    expect(result.type).toBe("ignore");
  });

  it("ignores an informational parking notice with no disruption keyword", () => {
    const result = parseSMS(
      "REM: Vous stationnez habituellement votre véhicule à Brossard pour prendre le REM? " +
        "Sachez que le stationnement Chevrier est également accessible gratuitement lundi et mardi " +
        "afin de simplifier les trajets entre la Rive-Sud et Montréal pendant la tenue de l'UCI. " +
        "Des navettes gratuites y font le lien avec la station du Quartier aux heures de pointe."
    );
    expect(result.type).toBe("ignore");
  });
});

// ── Reprise indéterminée — NOT a resolution ──────────────────────────────────

describe("parseSMS — reprise indéterminée is NOT treated as reprise", () => {
  it("'reprise indéterminée' with panne keyword → panne, not reprise", () => {
    const result = parseSMS("REM: Panne en cours, reprise indéterminée.");
    expect(result.type).toBe("panne");
  });

  it("'reprise indeterminee' (no accents) with panne keyword → panne", () => {
    const result = parseSMS("REM: Interruption de service. Reprise indeterminee.");
    expect(result.type).toBe("panne");
  });

  it("'indéterminée' alone does not trigger reprise", () => {
    const result = parseSMS("REM: Retard, reprise indéterminée.");
    expect(result.type).toBe("perturbation");
  });
});

// ── Accent normalisation ──────────────────────────────────────────────────────

describe("parseSMS — accent-insensitive station detection", () => {
  it("matches Île-des-Sœurs without accents in message", () => {
    const result = parseSMS("REM: Panne entre Ile-des-Soeurs et Gare Centrale.");
    expect(result.affectedStations).toContain("ile-des-soeurs");
  });

  it("matches Édouard-Montpetit without accents", () => {
    const result = parseSMS("REM: Ralentissement entre Edouard-Montpetit et Canora.");
    expect(result.affectedStations).toContain("edouard-montpetit");
  });

  it("matches Côte-de-Liesse without accent", () => {
    const result = parseSMS("REM: Panne entre Cote-de-Liesse et Montpellier.");
    expect(result.affectedStations).toContain("cote-de-liesse");
  });
});

// ── Administrative message filtering ─────────────────────────────────────────

describe("parseSMS — administrative message filtering", () => {
  it("ignores subscription confirmation", () => {
    const result = parseSMS("Nous confirmons votre abonnement au service d'alertes REM.");
    expect(result.type).toBe("ignore");
  });

  it("ignores unsubscribe instructions", () => {
    const result = parseSMS("Textez ARRET pour vous desabonner.");
    expect(result.type).toBe("ignore");
  });

  it("ignores English subscription confirmation", () => {
    const result = parseSMS("Subscription confirmed. Text STOP to unsubscribe.");
    expect(result.type).toBe("ignore");
  });

  it("does NOT ignore a real panne that contains an unsubscribe suffix", () => {
    const result = parseSMS(
      "REM: Panne sur la ligne A1. Textez ARRET pour vous desabonner."
    );
    expect(result.type).toBe("panne");
  });

  it("does NOT ignore 'service normal' even if it has an unsubscribe suffix", () => {
    const result = parseSMS(
      "REM: Service normal du REM. Pour vous désabonner, textez ARRET."
    );
    expect(result.type).toBe("reprise");
  });
});

// ── Informational advisory filtering ─────────────────────────────────────────

describe("parseSMS — informational advisories are ignored", () => {
  const advisory =
    "REM: En raison de la forte affluence observée pendant la rentrée scolaire, " +
    "la station Édouard-Montpetit connaît un achalandage élevé entre 7h45 et 8h30. " +
    "Les temps de déplacement à l'intérieur de la station peuvent être plus longs " +
    "durant cette période. Merci de prévoir vos déplacements en conséquence.";

  it("ignores the back-to-school crowding advisory", () => {
    expect(parseSMS(advisory).type).toBe("ignore");
  });

  it("does NOT ignore a real perturbation that mentions heavy ridership", () => {
    const result = parseSMS(
      "REM: En raison de la forte affluence, des ralentissements sont à prévoir entre McGill et Canora."
    );
    expect(result.type).toBe("perturbation");
  });

  it("does NOT ignore an interruption that mentions heavy ridership", () => {
    const result = parseSMS(
      "REM: En raison de l'achalandage, service interrompu à la station Édouard-Montpetit."
    );
    expect(result.type).toBe("panne");
  });
});

// ── 'ARRET pour vous desabonner' edge case ───────────────────────────────────

describe("parseSMS — arret in unsubscribe context is not a panne", () => {
  it("pure unsubscribe message with arret is ignored", () => {
    const result = parseSMS("Textez ARRET pour vous desabonner du service.");
    expect(result.type).toBe("ignore");
  });

  it("panne with another panne keyword is still panne even with arret unsubscribe text", () => {
    const result = parseSMS(
      "REM: Interruption de service. ARRET pour vous desabonner."
    );
    // 'interruption de service' is a panne keyword; arret here is in unsubscribe context
    expect(result.type).toBe("panne");
  });
});

// ── Station extraction ────────────────────────────────────────────────────────

describe("parseSMS — affected station extraction", () => {
  it("extracts stations from 'entre X et Y'", () => {
    const result = parseSMS("REM: Panne entre Brossard et Gare Centrale.");
    expect(result.affectedStations).toContain("brossard");
    expect(result.affectedStations).toContain("gare-centrale");
  });

  it("extracts a single station via fallback scan", () => {
    const result = parseSMS("REM: Retard à la station Panama.");
    expect(result.affectedStations).toContain("panama");
  });

  it("whole-network message produces no station list (affectedSections covers all)", () => {
    const result = parseSMS("REM: Panne sur l'ensemble du réseau.");
    expect(result.affectedSections.length).toBeGreaterThan(0);
  });
});

// ── Resumption time extraction ────────────────────────────────────────────────

describe("parseSMS — resumptionTime extraction", () => {
  it("extracts 'Reprise prévue: 09h15'", () => {
    const result = parseSMS("REM: Panne en cours. Reprise prévue: 09h15.");
    expect(result.resumptionTime).toBe("09h15");
  });

  it("extracts 'Reprise prevue 14h30' (no colon, no accent)", () => {
    const result = parseSMS("REM: Retard. Reprise prevue 14h30.");
    expect(result.resumptionTime).toBe("14h30");
  });

  it("returns null when no resumption time is present", () => {
    const result = parseSMS("REM: Panne en cours, reprise indéterminée.");
    expect(result.resumptionTime).toBeNull();
  });
});

// ── Planned maintenance ───────────────────────────────────────────────────────

describe("parseSMS — travaux planifiés is maintenance, not panne/perturbation", () => {
  it("'interruption de service ... travaux planifiés' → maintenance, not panne", () => {
    const result = parseSMS(
      "Interruption de service sur l'ensemble du reseau. Travaux planifiés."
    );
    expect(result.type).toBe("maintenance");
  });

  it("'poursuite des travaux planifiés. reprise indéterminée' → maintenance, not perturbation", () => {
    const result = parseSMS(
      "REM: Poursuite des travaux planifiés. Reprise indéterminée. Options de transport disponibles."
    );
    expect(result.type).toBe("maintenance");
  });

  it("detects maintenance from 'arrêt planifié' without accents", () => {
    const result = parseSMS("REM: Arret planifie sur la ligne A1 ce soir.");
    expect(result.type).toBe("maintenance");
  });
});

// ── English-locale fixture ────────────────────────────────────────────────────

describe("parseSMS — English-language messages", () => {
  it("ignores an English delay notice with no French keyword", () => {
    const result = parseSMS("REM: Delays are expected on the A1 line due to an incident.");
    // 'delays' matches no French keyword; with no classification keyword the
    // message is informational and ignored rather than stored as perturbation.
    expect(result.type).toBe("ignore");
  });
});

// ── Announced future start ("dès 23h30") ─────────────────────────────────────

describe("parseSMS — futureStartTime extraction", () => {
  it("extracts 'dès 23h30' from a night-closure announcement", () => {
    const result = parseSMS(
      "REM: Interruption de service des 23h30 et jusqu'a fin de service entre les stations Gare Centrale et Panama, dans toutes les directions. Cause: Travaux d'urgence."
    );
    expect(result.type).toBe("panne");
    expect(result.futureStartTime).toBe("23h30");
  });

  it("extracts 'à partir de 22h00'", () => {
    const result = parseSMS(
      "REM: Interruption de service à partir de 22h00 entre Brossard et Panama."
    );
    expect(result.futureStartTime).toBe("22h00");
  });

  it("returns null for an immediate interruption (no announced start)", () => {
    const result = parseSMS(
      "REM: Interruption service entre Gare Centrale et Panama toutes directions. Bris equipement."
    );
    expect(result.futureStartTime).toBeNull();
  });

  it("does not confuse 'Reprise prévue: 16h15' with a future start", () => {
    const result = parseSMS(
      "REM: Interruption service entre Brossard et Panama. Reprise prévue: 16h15."
    );
    expect(result.resumptionTime).toBe("16h15");
    expect(result.futureStartTime).toBeNull();
  });
});

// ── Cross-line section computation ────────────────────────────────────────────

describe("parseSMS — cross-line 'entre X et Y' sections", () => {
  it("routes Côte-de-Liesse → Brossard through Gare Centrale (A1 + trunk)", () => {
    const result = parseSMS(
      "REM: Panne entre les stations Côte-de-Liesse et Brossard, toutes directions."
    );
    expect(result.affectedStations).toEqual(["cote-de-liesse", "brossard"]);
    // 4 A1 sections + 5 trunk sections (gare-centrale … cote-de-liesse)
    expect(result.affectedSections).toHaveLength(9);
    expect(result.affectedSections).toContain("brossard_du-quartier");
    expect(result.affectedSections).toContain("ile-des-soeurs_gare-centrale");
    expect(result.affectedSections).toContain("gare-centrale_mcgill");
    expect(result.affectedSections).toContain("mont-royal_cote-de-liesse");
    // …but nothing past Côte-de-Liesse on the trunk, and no A3/A4 branches
    expect(result.affectedSections).not.toContain("cote-de-liesse_montpellier");
    expect(result.affectedSections).not.toContain("bois-franc_des-sources");
    expect(result.affectedSections).not.toContain("bois-franc_sunnybrooke");
  });

  it("same-line pair is unchanged (Brossard → Du Quartier)", () => {
    const result = parseSMS("REM: Panne entre Brossard et Du Quartier.");
    expect(result.affectedSections).toEqual(["brossard_du-quartier"]);
  });

  it("A3 ↔ A4 pair routes through the shared trunk", () => {
    const result = parseSMS("REM: Panne entre Anse-à-l'Orme et Deux-Montagnes.");
    // 4 A3 branch + 8 trunk + 6 A4 branch sections
    expect(result.affectedSections).toHaveLength(18);
    expect(result.affectedSections).toContain("kirkland_anse-a-l-orme");
    expect(result.affectedSections).toContain("gare-centrale_mcgill");
    expect(result.affectedSections).toContain("grand-moulin_deux-montagnes");
    expect(result.affectedSections).not.toContain("brossard_du-quartier");
  });

  it("line keyword does not add a whole branch when stations were extracted", () => {
    const result = parseSMS("REM: Panne entre Du Quartier et Panama. Ligne A1.");
    expect(result.affectedSections).toEqual(["du-quartier_panama"]);
  });
});

describe("isAnnouncedStartInFuture", () => {
  // All times America/Toronto (EDT, UTC-4 in summer).
  it("23h30 announced at 21:26 is in the future", () => {
    const now = new Date("2026-06-27T01:26:00Z"); // 21:26 Toronto
    expect(isAnnouncedStartInFuture("23h30", now)).toBe(true);
  });

  it("23h30 announced at 23:35 has already started", () => {
    const now = new Date("2026-06-27T03:35:00Z"); // 23:35 Toronto
    expect(isAnnouncedStartInFuture("23h30", now)).toBe(false);
  });

  it("23h30 announced at 23:20 (within 15 min) is not 'future'", () => {
    const now = new Date("2026-06-27T03:20:00Z"); // 23:20 Toronto
    expect(isAnnouncedStartInFuture("23h30", now)).toBe(false);
  });

  it("00h15 announced at 23:50 crosses midnight and is in the future", () => {
    const now = new Date("2026-06-27T03:50:00Z"); // 23:50 Toronto
    expect(isAnnouncedStartInFuture("0h15", now)).toBe(true);
  });

  it("rejects malformed input", () => {
    expect(isAnnouncedStartInFuture("soir", new Date())).toBe(false);
  });
});
