import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";

// ── Rate limiting ─────────────────────────────────────────────────────────────
// Per-instance in-memory limiter (sufficient for a single-container deploy)
const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW = 10 * 60 * 1000; // 10 minutes
const MAX_REQUESTS_PER_WINDOW = 10; // plenty for legitimate token refreshes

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
// FCM registration tokens are typically ~152 chars; allow up to 300 for safety.
const TOKEN_MAX_LEN = 300;

// Exhaustive list of valid station IDs (prevents garbage being stored)
const VALID_STATION_IDS = new Set([
  "brossard", "du-quartier", "panama", "ile-des-soeurs",
  "gare-centrale", "mcgill", "edouard-montpetit", "canora", "mont-royal",
  "cote-de-liesse", "montpellier", "du-ruisseau", "bois-franc", "sunnybrooke",
  "roxboro-pierrefonds", "ile-bigras", "sainte-dorothee", "grand-moulin",
  "deux-montagnes",
]);

function validateStations(raw: unknown): string[] | null {
  if (!Array.isArray(raw)) return null;
  if (raw.length > VALID_STATION_IDS.size) return null; // more than total stations → invalid
  for (const item of raw) {
    if (typeof item !== "string" || !VALID_STATION_IDS.has(item)) return null;
  }
  return raw as string[];
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function tokenDocId(token: string): string {
  return createHash("sha256").update(token).digest("hex").substring(0, 32);
}

// ── Routes ────────────────────────────────────────────────────────────────────

/** POST /api/push/register — register or refresh an FCM token */
export async function POST(request: NextRequest) {
  if (isRateLimited(getClientIP(request))) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    let body: { token?: unknown; preferences?: { stations?: unknown } };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const { token, preferences, deviceId } = body as {
      token?: unknown;
      preferences?: { stations?: unknown };
      deviceId?: unknown;
    };

    if (
      !token ||
      typeof token !== "string" ||
      token.trim().length === 0 ||
      token.trim().length > TOKEN_MAX_LEN
    ) {
      return NextResponse.json(
        { error: "Invalid token" },
        { status: 400 }
      );
    }

    // Validate stations if provided
    let stations: string[] | undefined;
    if (preferences?.stations !== undefined) {
      const validated = validateStations(preferences.stations);
      if (validated === null) {
        return NextResponse.json(
          { error: "Invalid stations" },
          { status: 400 }
        );
      }
      stations = validated;
    }

    // Validate deviceId if provided (16 hex chars from Android ID hash)
    const validatedDeviceId =
      typeof deviceId === "string" && /^[a-f0-9]{16}$/.test(deviceId)
        ? deviceId
        : undefined;

    const db = getDb();
    const docId = tokenDocId(token.trim());
    const ref = db.collection(COLLECTIONS.FCM_TOKENS).doc(docId);
    const existing = await ref.get();

    if (existing.exists) {
      const update: Record<string, unknown> = {
        lastSeen: FieldValue.serverTimestamp(),
      };
      if (stations !== undefined) {
        update["preferences.stations"] = stations;
      }
      if (validatedDeviceId) {
        update["deviceId"] = validatedDeviceId;
      }
      await ref.update(update);
    } else {
      await ref.set({
        token: token.trim(),
        createdAt: FieldValue.serverTimestamp(),
        lastSeen: FieldValue.serverTimestamp(),
        preferences: {
          stations: stations ?? [],
        },
        ...(validatedDeviceId && { deviceId: validatedDeviceId }),
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("push/register POST error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/** DELETE /api/push/register — remove an FCM token on uninstall / opt-out */
export async function DELETE(request: NextRequest) {
  if (isRateLimited(getClientIP(request))) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    let body: { token?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }

    const { token } = body;
    if (!token || typeof token !== "string" || token.trim().length > TOKEN_MAX_LEN) {
      return NextResponse.json({ error: "Invalid token" }, { status: 400 });
    }

    const db = getDb();
    await db
      .collection(COLLECTIONS.FCM_TOKENS)
      .doc(tokenDocId(token.trim()))
      .delete();

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("push/register DELETE error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
