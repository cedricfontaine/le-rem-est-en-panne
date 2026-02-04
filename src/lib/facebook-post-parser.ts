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
    const model = genAI.getGenerativeModel({
      model: "gemini-1.5-flash",
      generationConfig: { temperature: 0 },
      systemInstruction: `You are a classifier for REM (Réseau express métropolitain) in Montreal. We ONLY want first-hand USER REPORTS of train service problems. Be very strict.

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
- "Door broken at Canora" / "aucune porte n'ouvre" (doors = station infrastructure) -> skip, extract stationId
- "16:30 Gare Centrale 16:45 Du Ruisseau" (schedule/trip) -> skip, extract stationId
- "bus jusqu'à la station Panama" (question) -> skip, stationId: "panama"

Given the post text below, reply with a single JSON object only: {"type": "panne"|"retard"|"autre"|"skip", "stationId": "<id>|null"}. When in doubt, use "skip". ALWAYS extract stationId when a REM station is mentioned. Valid stationIds: ${REM_STATION_IDS}.`,
    });

    const userMessage = `Post text:\n${text.substring(0, 2000)}`;
    const result = await model.generateContent(userMessage);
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
