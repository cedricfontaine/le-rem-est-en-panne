import { NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { createHash } from "crypto";

export const dynamic = "force-dynamic";

// Simple in-memory rate limiting for admin endpoints
const adminRateLimitMap = new Map<string, number[]>();
const ADMIN_RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const MAX_ADMIN_REQUESTS_PER_WINDOW = 20;

function isAdminRateLimited(identifier: string): boolean {
  const now = Date.now();
  const requests = adminRateLimitMap.get(identifier) || [];
  const recentRequests = requests.filter(
    (time) => now - time < ADMIN_RATE_LIMIT_WINDOW
  );
  if (recentRequests.length >= MAX_ADMIN_REQUESTS_PER_WINDOW) return true;
  recentRequests.push(now);
  adminRateLimitMap.set(identifier, recentRequests);
  return false;
}

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.substring(7)
      : new URL(request.url).searchParams.get("token");

    const adminToken = process.env.ADMIN_TOKEN || "rem-admin-2026";

    if (!token || token !== adminToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const tokenHash = createHash("sha256").update(token).digest("hex").substring(0, 16);
    if (isAdminRateLimited(tokenHash)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const db = getDb();
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Count registered FCM tokens (cheap: count() aggregate query)
    const registeredCount = await db
      .collection(COLLECTIONS.FCM_TOKENS)
      .count()
      .get();

    // Fetch notification log entries from last 24h to sum sentCount
    const logsSnap = await db
      .collection(COLLECTIONS.NOTIFICATION_LOGS)
      .where("timestamp", ">=", twentyFourHoursAgo)
      .orderBy("timestamp", "desc")
      .get();

    const sentLast24h = logsSnap.docs.reduce(
      (sum, doc) => sum + (doc.data().sentCount ?? 0),
      0
    );

    // Build event list for the last 24h (most recent first)
    const events = logsSnap.docs.map((doc) => {
      const d = doc.data();
      return {
        timestamp: d.timestamp?.toDate().toISOString() ?? new Date().toISOString(),
        oldStatus: d.oldStatus as string,
        newStatus: d.newStatus as string,
        totalTokens: d.totalTokens as number | undefined,
        attempted: d.attempted as number | undefined,
        sentCount: d.sentCount as number,
        failureCount: d.failureCount as number | undefined,
        errorCounts: d.errorCounts as Record<string, number> | undefined,
        deferred: d.deferred as boolean | undefined,
      };
    });

    return NextResponse.json({
      registeredTokens: registeredCount.data().count,
      sentLast24h,
      events,
    });
  } catch (error) {
    console.error("Admin notifications API error:", error);
    return NextResponse.json({ error: "Failed to fetch notification stats" }, { status: 500 });
  }
}
