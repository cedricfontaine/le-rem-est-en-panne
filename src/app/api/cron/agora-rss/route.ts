import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import Parser from "rss-parser";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { FieldValue } from "firebase-admin/firestore";
import { parseFacebookPostWithGemini } from "@/lib/facebook-post-parser";
import { extractRssItemText, mentionsREM } from "@/lib/rss-helper";
import { maybeSendNotifications } from "@/lib/push-notifications";
import { incrementReportsByHour } from "@/lib/reports-by-hour";
import { maybeRunDailyRemScrape } from "@/lib/rem-status-scraper";
import { syncRemLiveIncidents } from "@/lib/rem-live-status-scraper";
import { withTimeout } from "@/lib/with-timeout";
import type { ReportType } from "@/lib/types";
import { USER_REPORTS_MANY_THRESHOLD } from "@/lib/constants";

const VALID_TYPES: ReportType[] = ["panne", "retard", "autre", "portes"];
const MAX_POST_AGE_MS = 60 * 60 * 1000; // 1 hour – only ingest posts this fresh
const TEXT_PREVIEW_LEN = 80;
const AGORA_RSS_URL = "https://forum.agoramtl.com/t/transport-en-commun-etat-du-service/9818.rss";

function getCronToken(request: NextRequest): string | null {
  const header = request.headers.get("x-agora-rss-cron-token");
  if (header) return header;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return null;
}

function hashExternalId(externalId: string): string {
  return createHash("sha256").update(externalId).digest("hex").substring(0, 16);
}

export async function GET(request: NextRequest) {
  try {
    // Authenticate request
    const token = getCronToken(request);
    const expectedToken = process.env.AGORA_RSS_CRON_TOKEN;

    if (!expectedToken) {
      console.error("[Agora RSS] AGORA_RSS_CRON_TOKEN environment variable not set");
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    if (!token || token !== expectedToken) {
      console.error(
        `[Agora RSS] Unauthorized request - token received: ${token ? "yes" : "no"}, expected: ${expectedToken ? "yes" : "no"}`
      );
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Piggyback the once-per-day REM status scrape onto this frequent cron.
    // Wrapped so a scrape failure never affects RSS ingestion.
    try {
      const scrape = await withTimeout(maybeRunDailyRemScrape(getDb()), 20_000, "daily REM scrape");
      if (scrape.ran) {
        console.log(
          `[Agora RSS] Daily REM scrape ran: ${scrape.added} added, ${scrape.skipped} skipped`
        );
      }
    } catch (error) {
      console.error("[Agora RSS] Daily REM scrape failed:", error);
    }

    // Live incident sync (rem.info "Réseau" tab) — a second, independent
    // source of truth alongside the Twilio SMS webhook. Runs every invocation
    // (every 5 min), not throttled to once/day. Own try/catch so a failure
    // never blocks RSS ingestion.
    try {
      const liveSync = await withTimeout(syncRemLiveIncidents(getDb()), 20_000, "REM live incident sync");
      // Logged every cycle (even 0/0/0) so a healthy-but-idle scraper is
      // distinguishable in Cloud Run logs from one that silently stopped running.
      console.warn(
        liveSync
          ? `[Agora RSS] REM live sync: ${liveSync.created} created, ${liveSync.resolved} resolved, ${liveSync.skipped} skipped`
          : "[Agora RSS] REM live sync: scrape failed (panel not found)"
      );
    } catch (error) {
      console.error("[Agora RSS] REM live incident sync failed:", error);
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      console.error("[Agora RSS] GEMINI_API_KEY not configured");
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      );
    }

    // Fetch RSS feed
    console.log("[Agora RSS] Fetching RSS feed from", AGORA_RSS_URL);
    const parser = new Parser();
    let feed;
    try {
      feed = await withTimeout(parser.parseURL(AGORA_RSS_URL), 10_000, "Agora RSS fetch");
    } catch (error) {
      console.error("[Agora RSS] Failed to fetch/parse RSS:", error);
      return NextResponse.json(
        { error: "Failed to fetch RSS feed" },
        { status: 500 }
      );
    }

    if (!feed.items || feed.items.length === 0) {
      return NextResponse.json({
        accepted: 0,
        skipped: 0,
        message: "No items in RSS feed",
      });
    }

    const db = getDb();
    const oneHourMs = 60 * 60 * 1000;
    const now = Date.now();

    const prevStatusDoc = await db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get();
    const prevGlobalStatus = prevStatusDoc.data()?.globalStatus ?? "ok";

    // First filter: only keep items from the last hour
    const recentItems = feed.items.filter((item) => {
      const timestamp = item.pubDate ? new Date(item.pubDate) : new Date();
      const ageMs = now - timestamp.getTime();
      return ageMs <= MAX_POST_AGE_MS;
    });
    
    console.log(
      `[Agora RSS] Found ${recentItems.length} recent items (< 1h) out of ${feed.items.length} total`
    );

    if (recentItems.length === 0) {
      return NextResponse.json({
        accepted: 0,
        skipped: feed.items.length,
        message: "No recent items found (all older than 1 hour)",
      });
    }

    // Second filter: only keep items that mention REM
    const remItems = recentItems.filter(mentionsREM);
    console.log(
      `[Agora RSS] Found ${remItems.length} REM-related items out of ${recentItems.length} recent items`
    );

    if (remItems.length === 0) {
      return NextResponse.json({
        accepted: 0,
        skipped: feed.items.length,
        message: "No REM-related items found in recent posts",
      });
    }

    // Dedup: load all externalIds already in Firestore
    const itemGuids = remItems
      .map((item) => item.guid || item.link || item.id || "")
      .filter((guid) => guid.length > 0);

    const existingIds = new Set<string>();
    const IN_LIMIT = 30;
    for (let i = 0; i < itemGuids.length; i += IN_LIMIT) {
      const chunk = itemGuids.slice(i, i + IN_LIMIT);
      const snap = await db
        .collection(COLLECTIONS.USER_REPORTS)
        .where("source", "==", "agora")
        .where("externalId", "in", chunk)
        .get();
      snap.docs.forEach((doc) => {
        const ext = doc.data().externalId;
        if (ext) existingIds.add(ext);
      });
    }

    // Filter survivors: skip items without externalId, dedup, or empty text
    const survivors: Array<{
      externalId: string;
      text: string;
      timestamp: Date;
      textPreview: string;
    }> = [];
    let skipped = 0;

    for (const item of remItems) {
      const externalId = item.guid || item.link || item.id || "";
      if (!externalId) { skipped++; continue; }
      if (existingIds.has(externalId)) { skipped++; continue; }

      const text = extractRssItemText(item);
      if (!text || text.trim().length === 0) { skipped++; continue; }

      const timestamp = item.pubDate ? new Date(item.pubDate) : new Date();
      survivors.push({
        externalId,
        text,
        timestamp,
        textPreview: text.substring(0, TEXT_PREVIEW_LEN).replace(/\n/g, " "),
      });
    }

    // Classify all survivors in parallel — collapses N×latency to ~1 round-trip
    const classifications = await withTimeout(
      Promise.allSettled(
        survivors.map(({ text }) => parseFacebookPostWithGemini(text, apiKey))
      ),
      15_000,
      "Gemini classifications"
    );

    // Store accepted results
    let accepted = 0;

    for (let i = 0; i < survivors.length; i++) {
      const { externalId, text, timestamp, textPreview } = survivors[i];
      const result = classifications[i];

      if (result.status === "rejected") {
        skipped++;
        console.error(`[Agora RSS] Gemini API error for item ${externalId}:`, result.reason);
        continue;
      }

      const parsed = result.value;
      console.log(
        `[Agora RSS] Item externalId=${externalId} Gemini type=${parsed.type} stationId=${parsed.stationId ?? "null"} textPreview=${textPreview}${text.length > TEXT_PREVIEW_LEN ? "…" : ""}`
      );

      if (parsed.type === "skip") {
        skipped++;
        console.log(`[Agora RSS] Skipped (not REM train): externalId=${externalId}`);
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
        source: "agora",
        externalId,
        messagePreview,
      });
      await incrementReportsByHour(db, timestamp);

      existingIds.add(externalId);
      accepted++;
    }

    // Update status if reports were accepted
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
    console.error("[Agora RSS] Error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
