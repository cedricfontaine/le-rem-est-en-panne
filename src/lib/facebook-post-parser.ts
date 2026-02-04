import { GoogleGenerativeAI } from "@google/generative-ai";
import type { ReportType } from "./types";

const REM_STATION_IDS =
  "brossard, du-quartier, panama, ile-des-soeurs, gare-centrale, mcgill, edouard-montpetit, canora, mont-royal, cote-de-liesse, montpellier, du-ruisseau, bois-franc, sunnybrooke, roxboro-pierrefonds, ile-bigras, sainte-dorothee, grand-moulin, deux-montagnes";

export interface ParsedPost {
  type: ReportType;
  stationId: string | null;
}

const VALID_TYPES: ReportType[] = ["panne", "retard", "autre"];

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

    const prompt = `You are a classifier for REM (Réseau express métropolitain) user reports in Montreal.

Given a social media post text (French or English), extract:
1. type: one of "panne" (outage/breakdown), "retard" (delay), "autre" (other). Use "panne" for full service interruption, "retard" for delays, "autre" if unclear or not about REM status.
2. stationId: only if a REM station is clearly mentioned; otherwise null. Must be exactly one of these IDs: ${REM_STATION_IDS}. Use the exact id from this list (e.g. "cote-de-liesse", "deux-montagnes", "gare-centrale").

Reply with a single JSON object only, no markdown, no explanation. Example: {"type":"retard","stationId":"gare-centrale"}

Post text:
${text.substring(0, 2000)}`;

    const result = await model.generateContent(prompt);
    const response = result.response;
    const raw = response.text();
    if (!raw) return fallback;

    const cleaned = raw.replace(/^[\s\S]*?(\{[\s\S]*\})[\s\S]*$/m, "$1").trim();
    const parsed = JSON.parse(cleaned) as { type?: string; stationId?: string | null };

    const type =
      parsed.type && VALID_TYPES.includes(parsed.type as ReportType)
        ? (parsed.type as ReportType)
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
