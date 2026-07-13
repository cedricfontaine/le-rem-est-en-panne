import { GoogleGenerativeAI, type GenerativeModel } from "@google/generative-ai";
import type { ReportType } from "./types";

const REM_STATION_IDS =
  "brossard, du-quartier, panama, ile-des-soeurs, gare-centrale, mcgill, edouard-montpetit, canora, mont-royal, cote-de-liesse, montpellier, du-ruisseau, bois-franc, sunnybrooke, roxboro-pierrefonds, ile-bigras, sainte-dorothee, grand-moulin, deux-montagnes";

export type ParsedPostType = ReportType | "skip";

export interface ParsedPost {
  type: ParsedPostType;
  stationId: string | null;
}

const VALID_TYPES: ReportType[] = ["panne", "retard", "autre", "portes"];
const VALID_TYPES_OR_SKIP: ParsedPostType[] = [...VALID_TYPES, "skip"];

const STATION_IDS_LIST = REM_STATION_IDS.split(", ");

const SYSTEM_INSTRUCTION = `You are a classifier for REM (Réseau express métropolitain) in Montreal. We ONLY want first-hand USER REPORTS of train service problems. Be very strict.

### CLASSIFICATION PROTOCOL
1. ANALYZE: Is the user experiencing a CURRENT problem with the TRAIN movement or SERVICE availability?
2. FILTER -> SKIP: Station Infrastructure (Doors, Elevators, Cleanliness); Questions; or **incident is over / service back to normal** (e.g. "Service normal sur l'ensemble du réseau", "reprise", "rétablissement", "back to normal", "dans les deux directions" as status update). We only want reports of an ONGOING problem, not "all clear" or resumption messages.
3. CATEGORIZE (only if there is a current problem):
   - "panne": Total service stoppage (e.g., "Le REM ne bouge plus").
   - "retard": Slow movement or waiting on platform. Include: "Ralentissement de service", "ralentissement", delays, "on a dû sortir du train", "sortir pour le vider", long wait.
   - "portes": Doors not opening (e.g. "Les portes ne s'ouvrent pas", "portes ne s'ouvrent pas", "doors won't open").
   - "autre": Train-specific issues (e.g., "Train too full to board", "Emergency brake pulled").
   When the post mentions "Entre les stations X et Y" or "entre les stations X", extract the first station as stationId (e.g. "Côte-de-Liesse" -> "cote-de-liesse").

### STRICT NEGATIVE EXAMPLES (Always Skip)
- "Escalator broken at McGill" -> {"type": "skip", "stationId": "mcgill"}
- "Why is there no bus at Brossard?" -> {"type": "skip", "stationId": "brossard"}
- "The moon looks great from the train" -> {"type": "skip", "stationId": null}
- "Elevator out of service at Canora" (elevator = station infrastructure) -> skip, extract stationId
- "16:30 Gare Centrale 16:45 Du Ruisseau" (schedule/trip) -> skip, extract stationId
- "bus jusqu'à la station Panama" (question) -> skip, stationId: "panama"
- "Service normal sur l'ensemble du réseau, dans les deux directions" (incident over, back to normal) -> skip, stationId: null or extract if station mentioned

Given the post text below, reply with a single JSON object only: {"type": "panne"|"retard"|"autre"|"portes"|"skip", "stationId": "<id>|null"}. When in doubt, use "skip". ALWAYS extract stationId when a REM station is mentioned. Valid stationIds: ${REM_STATION_IDS}.`;

let _model: GenerativeModel | null = null;
let _lastKey: string | null = null;

function getModel(apiKey: string): GenerativeModel {
  if (_model && _lastKey === apiKey) return _model;
  const genAI = new GoogleGenerativeAI(apiKey);
  _model = genAI.getGenerativeModel({
    model: "gemini-2.5-flash-lite",
    generationConfig: { temperature: 0 },
    systemInstruction: SYSTEM_INSTRUCTION,
  });
  _lastKey = apiKey;
  return _model;
}

/** Normalize for comparison: lowercase, strip accents, replace spaces with hyphens */
function normalizeForStationId(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, "-");
}

function parseStationId(value: string | null | undefined): string | null {
  if (value == null || typeof value !== "string") return null;
  const normalized = normalizeForStationId(value);
  if (STATION_IDS_LIST.includes(normalized)) return normalized;
  const withHyphens = value.trim().toLowerCase().replace(/\s+/g, "-");
  if (STATION_IDS_LIST.includes(withHyphens)) return withHyphens;
  return null;
}

/** When we can't get a valid Gemini response, discard the message (skip) instead of ingesting a default. */
const DISCARD: ParsedPost = { type: "skip", stationId: null };

/** Phrases that mean "incident over / service back to normal" -> always skip (do not ingest as retard). */
const RESUMPTION_PHRASES = [
  "service normal",
  "service normal sur",
  "reprise du service",
  "rétablissement",
  "retour à la normale",
  "back to normal",
  "normal service",
];

function isResumptionMessage(text: string): boolean {
  const lower = text.trim().toLowerCase();
  return RESUMPTION_PHRASES.some((phrase) => lower.includes(phrase));
}

export async function parseFacebookPostWithGemini(
  text: string,
  apiKey: string
): Promise<ParsedPost> {
  if (!text || typeof text !== "string" || text.trim().length === 0) {
    return DISCARD;
  }
  if (isResumptionMessage(text)) {
    return DISCARD;
  }

  try {
    const model = getModel(apiKey);

    const userMessage = `Post text:\n${text.substring(0, 2000)}`;
    const result = await model.generateContent(userMessage);
    const response = result.response;
    const raw = response.text();
    if (!raw) return DISCARD;

    const rawPreview = raw.substring(0, 300).replace(/\n/g, " ");
    console.log("[Facebook ingest] Gemini raw response: %s", rawPreview);

    const cleaned = raw.replace(/^[\s\S]*?(\{[\s\S]*\})[\s\S]*$/m, "$1").trim();
    const parsed = JSON.parse(cleaned) as { type?: string; stationId?: string | null };

    const rawType = parsed.type ? String(parsed.type).trim().toLowerCase() : "";
    const type: ParsedPostType =
      rawType && VALID_TYPES_OR_SKIP.includes(rawType as ParsedPostType)
        ? (rawType as ParsedPostType)
        : "skip";
    const stationId = parseStationId(parsed.stationId);

    return { type, stationId };
  } catch (err) {
    const e = err as { message?: string; status?: number; response?: { status?: number; statusText?: string; data?: unknown } };
    console.error(
      "[Facebook ingest] Gemini API error: message=%s status=%s response=%s",
      e?.message ?? String(err),
      e?.status ?? e?.response?.status,
      e?.response?.data != null ? JSON.stringify(e.response.data).slice(0, 200) : "n/a"
    );
    return DISCARD;
  }
}
