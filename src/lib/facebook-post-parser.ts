import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ReportType } from "./types";

const REM_STATION_IDS =
  "brossard, du-quartier, panama, ile-des-soeurs, gare-centrale, mcgill, edouard-montpetit, canora, mont-royal, cote-de-liesse, montpellier, du-ruisseau, bois-franc, sunnybrooke, roxboro-pierrefonds, ile-bigras, sainte-dorothee, grand-moulin, deux-montagnes";

export type ParsedPostType = ReportType | "skip";

export interface ParsedPost {
  type: ParsedPostType;
  stationId: string | null;
}

const VALID_TYPES: ReportType[] = ["panne", "retard", "autre"];
const VALID_TYPES_OR_SKIP: ParsedPostType[] = [...VALID_TYPES, "skip"];

function isValidStationId(id: string | null): boolean {
  if (!id || typeof id !== "string") return false;
  const list = REM_STATION_IDS.split(", ");
  return list.includes(id.trim().toLowerCase());
}

export async function parseFacebookPostWithGemini(
  text: string,
  apiKey: string
): Promise<ParsedPost> {
  const fallback: ParsedPost = { type: "autre", stationId: null };

  if (!text || typeof text !== "string" || text.trim().length === 0) {
    return fallback;
  }

  try {
    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });

    const prompt = `You are a classifier for REM (Réseau express métropolitain) in Montreal. We ONLY want first-hand USER REPORTS of train service problems. Be very strict.

    ### CLASSIFICATION PROTOCOL
    1. ANALYZE: Is the user experiencing a CURRENT problem with the TRAIN movement or SERVICE availability?
    2. FILTER: If the issue is about Station Infrastructure (Doors, Elevators, Cleanliness) or a Question -> SKIP.
    3. CATEGORIZE:
       - "panne": Total service stoppage (e.g., "Le REM ne bouge plus").
       - "retard": Slow movement or waiting on platform (e.g., "15 min wait").
       - "autre": Train-specific issues (e.g., "Train too full to board", "Emergency brake pulled").
    
    ### STRICT NEGATIVE EXAMPLES (Always Skip)
    - "Escalator broken at McGill" -> {"type": "skip", "stationId": "mcgill"}
    - "Why is there no bus at Brossard?" -> {"type": "skip", "stationId": "brossard"}
    - "The moon looks great from the train" -> {"type": "skip", "stationId": null}
    
    Given a social media post text (French or English), extract:
    1. type: one of "panne", "retard", "autre", or "skip". When in doubt, use "skip".
    2. stationId: ALWAYS extract when a REM station is clearly mentioned, regardless of type. Map to exactly one of these IDs: ${REM_STATION_IDS}. "Gare Centrale"→gare-centrale, "Du Ruisseau"→du-ruisseau, "Canora"→canora, "Panama"→panama, "Pierrefonds-Roxboro"→roxboro-pierrefonds, "Deux-Montagnes"→deux-montagnes, "McGill"→mcgill, "Brossard"→brossard. If multiple stations, pick the most relevant one. If none, null.
    
    Reply with a single JSON object only, no markdown, no explanation. Examples: {"type":"retard","stationId":"gare-centrale"} or {"type":"skip","stationId":"mcgill"} or {"type":"skip","stationId":null}
    
    Post text:
    ${text.substring(0, 2000)}`;
    
    const result = await model.generateContent(prompt);
    const response = result.response;
    const raw = response.text();
    if (!raw) return fallback;

    const cleaned = raw.replace(/^[\s\S]*?(\{[\s\S]*\})[\s\S]*$/m, "$1").trim();
    const parsed = JSON.parse(cleaned) as { type?: string; stationId?: string | null };

    const type: ParsedPostType =
      parsed.type && VALID_TYPES_OR_SKIP.includes(parsed.type as ParsedPostType)
        ? (parsed.type as ParsedPostType)
        : "autre";
    const stationId =
      parsed.stationId && isValidStationId(parsed.stationId)
        ? parsed.stationId.trim().toLowerCase()
        : null;

    return { type, stationId };
  } catch {
    return fallback;
  }
}
