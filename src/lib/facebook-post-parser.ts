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

    const prompt = `You are a classifier for REM (Réseau express métropolitain) train service reports in Montreal.

We ONLY want reports about the REM train/transport network: service outages (panne) or train delays (retard). Ignore everything else.

Given a social media post text (French or English), extract:
1. type: one of "panne", "retard", "autre", or "skip".
   - "panne": full train service interruption / line down.
   - "retard": train delays or slow service.
   - "autre": clearly about REM train service but neither panne nor retard (e.g. crowded train, minor incident).
   - "skip": NOT about REM train service. Use "skip" for: elevators, escalators, heating, air conditioning, building facilities, parking, station construction unrelated to train service, or any topic not about the train/line itself. When in doubt (train vs building/facility), use "skip".
2. stationId: only if a REM station is clearly mentioned; otherwise null. Must be exactly one of these IDs: ${REM_STATION_IDS}. Use the exact id from this list (e.g. "cote-de-liesse", "deux-montagnes", "gare-centrale").

Reply with a single JSON object only, no markdown, no explanation. Examples: {"type":"retard","stationId":"gare-centrale"} or {"type":"skip","stationId":null}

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
