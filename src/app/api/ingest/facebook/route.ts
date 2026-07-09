import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { parseFacebookPostWithGemini } from "@/lib/facebook-post-parser";
import { maybeSendNotifications } from "@/lib/push-notifications";
import { incrementReportsByHour } from "@/lib/reports-by-hour";
import type { ReportType } from "@/lib/types";
import { USER_REPORTS_MANY_THRESHOLD } from "@/lib/constants";

const VALID_TYPES: ReportType[] = ["panne", "retard", "autre", "portes"];
const MAX_POST_AGE_MS = 60 * 60 * 1000; // 1 hour – only ingest posts this fresh
const TEXT_PREVIEW_LEN = 80;

/** Apify webhook payload: items array or body with items/key */
interface FacebookPostItem {
  id?: string;
  text?: string;
  content?: string;
  timestamp?: string;
  createdTime?: string;
  [key: string]: unknown;
}

function getIngestToken(request: NextRequest): string | null {
  const header =
    request.headers.get("x-facebook-ingest-token") ??
    request.headers.get("x-apify-webhook-token");
  if (header) return header;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return null;
}

/** Apify default webhook payload shape */
function getDefaultDatasetIdFromApifyPayload(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const o = body as Record<string, unknown>;
  const eventData = o.eventData;
  const resource =
    o.resource ??
    (eventData && typeof eventData === "object" && "resource" in eventData
      ? (eventData as Record<string, unknown>).resource
      : undefined);
  if (!resource || typeof resource !== "object") return null;
  const id = (resource as Record<string, unknown>).defaultDatasetId;
  return typeof id === "string" && id.length > 0 ? id : null;
}

async function fetchApifyDatasetItems(
  datasetId: string,
  apiToken: string
): Promise<FacebookPostItem[]> {
  const url = `https://api.apify.com/v2/datasets/${datasetId}/items?format=json`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${apiToken}` },
  });
  if (!res.ok) {
    throw new Error(`Apify dataset fetch failed: ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data) ? (data as FacebookPostItem[]) : [];
}

function normalizeItems(body: unknown): FacebookPostItem[] {
  if (Array.isArray(body)) return body as FacebookPostItem[];
  if (body && typeof body === "object" && "items" in body && Array.isArray((body as { items: unknown }).items)) {
    return (body as { items: FacebookPostItem[] }).items;
  }
  return [];
}

function getExternalId(item: FacebookPostItem): string {
  const id = item.id ?? item.url ?? JSON.stringify(item);
  return typeof id === "string" ? id : String(id);
}

function getText(item: FacebookPostItem): string {
  const text = item.text ?? item.content ?? item.message ?? "";
  return typeof text === "string" ? text.trim() : "";
}

function getTimestamp(item: FacebookPostItem): Date {
  const raw = item.timestamp ?? item.createdTime ?? item.created_time;
  if (typeof raw === "string" || typeof raw === "number") {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

function hashExternalId(externalId: string): string {
  return createHash("sha256").update(externalId).digest("hex").substring(0, 16);
}

export async function POST(request: NextRequest) {
  try {
    const token = getIngestToken(request);
    const expectedToken =
      process.env.FACEBOOK_INGEST_TOKEN ?? process.env.APIFY_WEBHOOK_TOKEN;

    if (!expectedToken || token !== expectedToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body" },
        { status: 400 }
      );
    }

    let items = normalizeItems(body);

    // Apify default webhook: body has resource.defaultDatasetId but no items → fetch from Apify API
    if (items.length === 0) {
      const defaultDatasetId = getDefaultDatasetIdFromApifyPayload(body);
      if (defaultDatasetId) {
        const apifyToken =
          process.env.APIFY_API_TOKEN ?? process.env.APIFY_TOKEN;
        if (!apifyToken) {
          console.error("APIFY_API_TOKEN not set; cannot fetch dataset");
          return NextResponse.json(
            {
              error:
                "Server misconfiguration: Apify token required when using default webhook payload",
            },
            { status: 500 }
          );
        }
        try {
          items = await fetchApifyDatasetItems(defaultDatasetId, apifyToken);
        } catch (err) {
          console.error("Apify dataset fetch error:", err);
          return NextResponse.json(
            { error: "Failed to fetch dataset from Apify" },
            { status: 502 }
          );
        }
      }
    }

    if (items.length === 0) {
      return NextResponse.json(
        { accepted: 0, skipped: 0, message: "No items in payload or dataset" },
        { status: 200 }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("GEMINI_API_KEY not configured");
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      );
    }

    const db = getDb();
    const oneHourMs = 60 * 60 * 1000;

    const prevStatusDoc = await db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get();
    const prevGlobalStatus = prevStatusDoc.data()?.globalStatus ?? "ok";

    const payloadIds = items.map((item) => getExternalId(item));
    const existingIds = new Set<string>();
    // Dedup: load all externalIds already in Firestore (from this or previous runs)
    const IN_LIMIT = 30;
    for (let i = 0; i < payloadIds.length; i += IN_LIMIT) {
      const chunk = payloadIds.slice(i, i + IN_LIMIT);
      const snap = await db
        .collection(COLLECTIONS.USER_REPORTS)
        .where("source", "==", "facebook")
        .where("externalId", "in", chunk)
        .get();
      snap.docs.forEach((doc) => {
        const ext = doc.data().externalId;
        if (ext) existingIds.add(ext);
      });
    }

    // First pass: filter survivors (dedup, empty text, age)
    const survivors: Array<{
      externalId: string;
      text: string;
      timestamp: Date;
      textPreview: string;
    }> = [];
    let skipped = 0;

    for (const item of items) {
      const externalId = getExternalId(item);
      if (existingIds.has(externalId)) { skipped++; continue; }

      const text = getText(item);
      if (!text) { skipped++; continue; }

      const timestamp = getTimestamp(item);
      const ageMs = Date.now() - timestamp.getTime();
      if (ageMs > MAX_POST_AGE_MS) {
        skipped++;
        const textPreview = text.substring(0, TEXT_PREVIEW_LEN).replace(/\n/g, " ");
        console.warn(
          "[Facebook ingest] Skipped (too old): externalId=%s ageMinutes=%s textPreview=%s",
          externalId,
          Math.round(ageMs / 60000),
          textPreview + (text.length > TEXT_PREVIEW_LEN ? "…" : "")
        );
        continue;
      }

      survivors.push({
        externalId,
        text,
        timestamp,
        textPreview: text.substring(0, TEXT_PREVIEW_LEN).replace(/\n/g, " "),
      });
    }

    // Classify all survivors in parallel — collapses N×latency to ~1 round-trip
    const classifications = await Promise.allSettled(
      survivors.map(({ text }) => parseFacebookPostWithGemini(text, apiKey))
    );

    // Second pass: store accepted results
    let accepted = 0;

    for (let i = 0; i < survivors.length; i++) {
      const { externalId, text, timestamp, textPreview } = survivors[i];
      const result = classifications[i];

      if (result.status === "rejected") {
        skipped++;
        console.warn("[Facebook ingest] Gemini error for externalId=%s:", externalId, result.reason);
        continue;
      }

      const parsed = result.value;
      console.warn(
        "[Facebook ingest] Post externalId=%s Gemini type=%s stationId=%s textPreview=%s",
        externalId,
        parsed.type,
        parsed.stationId ?? "null",
        textPreview + (text.length > TEXT_PREVIEW_LEN ? "…" : "")
      );

      if (parsed.type === "skip") {
        skipped++;
        console.warn("[Facebook ingest] Skipped (not REM train): externalId=%s", externalId);
        continue;
      }

      const type = VALID_TYPES.includes(parsed.type) ? parsed.type : "autre";
      const stationId = parsed.stationId ?? null;
      const expiresAt = new Date(timestamp.getTime() + oneHourMs);
      const ipHash = hashExternalId(externalId);
      const messagePreview = text.substring(0, 1000);
      await db.collection(COLLECTIONS.USER_REPORTS).add({
        type,
        stationId,
        timestamp,
        ipHash,
        expiresAt,
        source: "facebook",
        externalId,
        messagePreview,
      });
      await incrementReportsByHour(db, timestamp);

      existingIds.add(externalId);
      accepted++;
    }

    if (accepted > 0) {
      const oneHourAgo = new Date(Date.now() - oneHourMs);
      const reportsCount = await db
        .collection(COLLECTIONS.USER_REPORTS)
        .where("timestamp", ">=", oneHourAgo)
        .count()
        .get();
      const newCount = reportsCount.data().count;

      let shouldSendManyReports = false;
      await db.runTransaction(async (txn) => {
        shouldSendManyReports = false;
        const statusRef = db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID);
        const statusDoc = await txn.get(statusRef);
        const prevActiveReports: number = statusDoc.data()?.activeUserReports ?? 0;
        txn.set(
          statusRef,
          { activeUserReports: newCount, lastUpdate: FieldValue.serverTimestamp() },
          { merge: true }
        );
        if (
          prevGlobalStatus === "ok" &&
          prevActiveReports < USER_REPORTS_MANY_THRESHOLD &&
          newCount >= USER_REPORTS_MANY_THRESHOLD
        ) {
          shouldSendManyReports = true;
        }
      });

      if (shouldSendManyReports) {
        await maybeSendNotifications("ok", "manyReports", [], undefined, { reportCount: newCount });
      }
    }

    return NextResponse.json({
      accepted,
      skipped,
      message: `Processed ${accepted} new, ${skipped} skipped`,
    });
  } catch (error) {
    console.error("Facebook ingest error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function GET() {
  return NextResponse.json(
    { error: "Method not allowed. Use POST." },
    { status: 405 }
  );
}
