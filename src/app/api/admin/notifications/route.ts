import { NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { createHash } from "crypto";
import { checkAdminAuth } from "@/lib/admin-auth";
import { createRateLimiter } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const isAdminRateLimited = createRateLimiter(60 * 1000, 20);

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.substring(7)
      : new URL(request.url).searchParams.get("token");

    const authError = checkAdminAuth(token);
    if (authError) return authError;

    const tokenHash = createHash("sha256").update(token!).digest("hex").substring(0, 16);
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
