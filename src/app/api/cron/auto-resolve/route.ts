import { NextRequest, NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { autoResolveStaleIncidents } from "@/lib/auto-resolve-closed-day";
import { updateGlobalStatus } from "@/lib/global-status";

export const dynamic = "force-dynamic";

function getCronToken(request: NextRequest): string | null {
  const header = request.headers.get("x-auto-resolve-cron-token");
  if (header) return header;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return new URL(request.url).searchParams.get("token");
}

export async function GET(request: NextRequest) {
  try {
    const token = getCronToken(request);
    const expectedToken = process.env.AUTO_RESOLVE_CRON_TOKEN;

    if (!expectedToken) {
      console.error("[auto-resolve] AUTO_RESOLVE_CRON_TOKEN not set");
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    if (!token || token !== expectedToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const db = getDb();
    const now = new Date();

    const activeSnap = await db
      .collection(COLLECTIONS.INCIDENTS)
      .where("isActive", "==", true)
      .get();

    const resolvedIds = await autoResolveStaleIncidents(db, activeSnap.docs, now);

    if (resolvedIds.size > 0) {
      await updateGlobalStatus(db);
    }

    return NextResponse.json({
      resolved: resolvedIds.size,
      message: `Auto-resolved ${resolvedIds.size} stale incident(s)`,
    });
  } catch (error) {
    console.error("[auto-resolve] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
