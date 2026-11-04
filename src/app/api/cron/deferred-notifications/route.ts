import { NextRequest, NextResponse } from "next/server";
import { sendDeferredNotifications } from "@/lib/push-notifications";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { autoResolveStaleIncidents } from "@/lib/auto-resolve-closed-day";
import { updateGlobalStatus } from "@/lib/global-status";
import { withTimeout } from "@/lib/with-timeout";

export const dynamic = "force-dynamic";

function getCronToken(request: NextRequest): string | null {
  const header = request.headers.get("x-deferred-notif-cron-token");
  if (header) return header;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return null;
}

/**
 * Resolves incidents left active past the most recent REM end-of-day closure.
 * Piggybacks on this every-minute cron instead of running in the cacheable
 * `GET /api/status` read path. Returns the number of incidents resolved.
 */
async function runAutoResolve(): Promise<number> {
  const db = getDb();
  const activeSnap = await db
    .collection(COLLECTIONS.INCIDENTS)
    .where("isActive", "==", true)
    .get();

  const resolvedIds = await autoResolveStaleIncidents(db, activeSnap.docs, new Date());

  if (resolvedIds.size > 0) {
    await updateGlobalStatus(db);
  }

  return resolvedIds.size;
}

export async function GET(request: NextRequest) {
  try {
    const token = getCronToken(request);
    const expectedToken = process.env.DEFERRED_NOTIF_CRON_TOKEN;

    if (!expectedToken) {
      console.error("[deferred-notifications] DEFERRED_NOTIF_CRON_TOKEN not set");
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    if (!token || token !== expectedToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { sent, skipped } = await withTimeout(
      sendDeferredNotifications(),
      25_000,
      "sendDeferredNotifications"
    );
    const resolved = await withTimeout(runAutoResolve(), 25_000, "runAutoResolve");

    return NextResponse.json({
      sent,
      skipped,
      resolved,
      message: `Sent ${sent} deferred notification(s), skipped ${skipped}, auto-resolved ${resolved} stale incident(s)`,
    });
  } catch (error) {
    console.error("[deferred-notifications] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
