import { NextRequest, NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import type { NotificationTimeslot } from "@/lib/types";
import { getStationById, isOpen } from "@/lib/stations";

// ── Rate limiting ─────────────────────────────────────────────────────────────
import { createHash } from "crypto";

const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW = 10 * 60 * 1000; // 10 minutes
const MAX_REQUESTS_PER_WINDOW = 20;

function getClientIP(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

function isRateLimited(ip: string): boolean {
  const key = createHash("sha256").update(ip).digest("hex").substring(0, 16);
  const now = Date.now();
  const hits = (rateLimitMap.get(key) ?? []).filter(
    (t) => now - t < RATE_LIMIT_WINDOW
  );
  if (hits.length >= MAX_REQUESTS_PER_WINDOW) return true;
  hits.push(now);
  rateLimitMap.set(key, hits);
  return false;
}

// ── Validation ────────────────────────────────────────────────────────────────
const VALID_STATION_IDS = new Set([
  "brossard", "du-quartier", "panama", "ile-des-soeurs",
  "gare-centrale", "mcgill", "edouard-montpetit", "canora", "mont-royal",
  "cote-de-liesse", "montpellier", "du-ruisseau", "bois-franc", "sunnybrooke",
  "roxboro-pierrefonds", "ile-bigras", "sainte-dorothee", "grand-moulin",
  "deux-montagnes",
  // A3 (West Island) — gated by opensAt at runtime
  "des-sources", "fairview-pointe-claire", "kirkland", "anse-a-l-orme",
]);

function isStationAvailable(id: string): boolean {
  const station = getStationById(id);
  return !!station && isOpen(station);
}

const MAX_TIMESLOTS = 5;
const MIN_START = 300;   // 05:00
const MAX_END = 1500;    // 01:00 next day
const MIN_GAP = 15;      // minutes

function validateDeviceId(raw: unknown): string | null {
  if (typeof raw !== "string" || !/^[a-f0-9]{16}$/.test(raw)) return null;
  return raw;
}

function validateTimeslots(raw: unknown): NotificationTimeslot[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > MAX_TIMESLOTS) return null;

  const result: NotificationTimeslot[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return null;

    const { days, startMinutes, endMinutes, boardingStationId, alightingStationId } = item as Record<string, unknown>;

    // days: non-empty array of unique 0–6 values
    if (!Array.isArray(days) || days.length === 0) return null;
    if (days.some((d) => typeof d !== "number" || !Number.isInteger(d) || d < 0 || d > 6)) return null;
    if (new Set(days).size !== days.length) return null;

    // startMinutes and endMinutes
    if (typeof startMinutes !== "number" || !Number.isInteger(startMinutes)) return null;
    if (typeof endMinutes !== "number" || !Number.isInteger(endMinutes)) return null;
    if (startMinutes < MIN_START || startMinutes > MAX_END - MIN_GAP) return null;
    if (endMinutes < MIN_START + MIN_GAP || endMinutes > MAX_END) return null;
    if (endMinutes - startMinutes < MIN_GAP) return null;

    // station IDs
    if (typeof boardingStationId !== "string" || !VALID_STATION_IDS.has(boardingStationId)) return null;
    if (typeof alightingStationId !== "string" || !VALID_STATION_IDS.has(alightingStationId)) return null;
    if (!isStationAvailable(boardingStationId) || !isStationAvailable(alightingStationId)) return null;

    result.push({ days: days as number[], startMinutes, endMinutes, boardingStationId, alightingStationId });
  }

  return result;
}

// ── GET /api/push/preferences?deviceId=... ────────────────────────────────────
export async function GET(request: NextRequest) {
  if (isRateLimited(getClientIP(request))) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const deviceId = validateDeviceId(request.nextUrl.searchParams.get("deviceId"));
  if (!deviceId) {
    return NextResponse.json({ error: "Invalid deviceId" }, { status: 400 });
  }

  try {
    const db = getDb();
    const snap = await db
      .collection(COLLECTIONS.FCM_TOKENS)
      .where("deviceId", "==", deviceId)
      .limit(1)
      .get();

    if (snap.empty) {
      return NextResponse.json({ timeslots: [] });
    }

    const data = snap.docs[0].data();
    const timeslots: NotificationTimeslot[] = data.preferences?.timeslots ?? [];
    return NextResponse.json({ timeslots });
  } catch (error) {
    console.error("push/preferences GET error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

// ── POST /api/push/preferences ────────────────────────────────────────────────
export async function POST(request: NextRequest) {
  if (isRateLimited(getClientIP(request))) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const deviceId = validateDeviceId(body.deviceId);
  if (!deviceId) {
    return NextResponse.json({ error: "Invalid deviceId" }, { status: 400 });
  }

  const timeslots = validateTimeslots(body.timeslots);
  if (timeslots === null) {
    return NextResponse.json({ error: "Invalid timeslots" }, { status: 400 });
  }

  try {
    const db = getDb();
    const snap = await db
      .collection(COLLECTIONS.FCM_TOKENS)
      .where("deviceId", "==", deviceId)
      .limit(1)
      .get();

    if (snap.empty) {
      return NextResponse.json({ error: "Device not registered" }, { status: 404 });
    }

    await snap.docs[0].ref.update({ "preferences.timeslots": timeslots });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("push/preferences POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
