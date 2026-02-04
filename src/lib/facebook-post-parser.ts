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

Definition of a user report: someone is reporting a problem they are experiencing or just experienced (e.g. "I'm stuck", "train is late", "no service", "we're delayed at X"). It must be a report of an issue, not an announcement, photo, or general post.

Given a social media post text (French or English), extract:
1. type: one of "panne", "retard", "autre", or "skip".
   - "panne": user reports full train service interruption / line down (e.g. "le REM est en panne", "plus de service").
   - "retard": user reports train delays or slow service (e.g. "en retard", "on attend depuis 20 min").
   - "autre": user clearly reports a REM train/service issue that is neither panne nor retard (e.g. "train bondé", minor incident they experienced). Only if it is clearly a first-hand report.
   - "skip": NOT a user report of a problem. Use "skip" for: photos, ambiance, "magnifique Lune", "à retenir", official announcements, rappels, schedule changes, fermetures du réseau (as news), elevators, heating, building, parking, or any post that is not someone reporting a service problem they experienced. When in doubt, use "skip".
2. stationId: ALWAYS extract when a REM station is clearly mentioned in the text, regardless of type. Map station names to exactly one of these IDs: ${REM_STATION_IDS}. Examples: "Pierrefonds-Roxboro" or "Station Pierrefonds-Roxboro" → "roxboro-pierrefonds"; "Gare Centrale" → "gare-centrale"; "Deux-Montagnes" → "deux-montagnes". If no station mentioned, use null.

Reply with a single JSON object only, no markdown, no explanation. Examples: {"type":"retard","stationId":"gare-centrale"} or {"type":"skip","stationId":"roxboro-pierrefonds"} (skip but station was mentioned)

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
