import { NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { createHash } from "crypto";
import { checkAdminAuth } from "@/lib/admin-auth";
import { createRateLimiter } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const isAdminRateLimited = createRateLimiter(60 * 1000, 20);

// Notification content mirrored from push-notifications.ts for display
const NOTIFICATION_CONTENT: Record<string, { title_fr: string; body_fr: string }> = {
  panne: { title_fr: "🚨 Le REM est en panne", body_fr: "Interruption de service en cours." },
  perturbation: { title_fr: "⚠️ Perturbation sur le REM", body_fr: "Des retards sont à prévoir." },
  ok: { title_fr: "✅ Le REM est de retour", body_fr: "Le service a repris normalement." },
  manyReports: { title_fr: "🔶 Possiblement en panne", body_fr: "Plusieurs utilisateurs signalent un problème." },
};

export type TimelineEventType = "incident" | "notification" | "threshold";

export interface TimelineEvent {
  id: string;
  type: TimelineEventType;
  timestamp: string;
  // incident fields
  incidentType?: string;
  description?: string;
  affectedSections?: string[];
  isActive?: boolean;
  source?: string;
  resolvedAt?: string;
  resolvedByIncidentId?: string;
  // notification fields
  oldStatus?: string;
  newStatus?: string;
  sentCount?: number;
  failureCount?: number;
  attempted?: number;
  deferred?: boolean;
  notifTitle?: string;
  notifBody?: string;
  reportCount?: number;
}

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : null;

    const authError = checkAdminAuth(token);
    if (authError) return authError;

    const tokenHash = createHash("sha256").update(token!).digest("hex").substring(0, 16);
    if (isAdminRateLimited(tokenHash)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const db = getDb();
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const [incidentsSnap, notifLogsSnap] = await Promise.all([
      db
        .collection(COLLECTIONS.INCIDENTS)
        .where("timestamp", ">=", sevenDaysAgo)
        .orderBy("timestamp", "desc")
        .limit(200)
        .get(),
      db
        .collection(COLLECTIONS.NOTIFICATION_LOGS)
        .where("timestamp", ">=", sevenDaysAgo)
        .orderBy("timestamp", "desc")
        .limit(200)
        .get(),
    ]);

    const events: TimelineEvent[] = [];

    for (const doc of incidentsSnap.docs) {
      const d = doc.data();
      const ts: Date = d.timestamp?.toDate ? d.timestamp.toDate() : new Date(d.timestamp);
      const resolvedAt: Date | undefined = d.resolvedAt?.toDate
        ? d.resolvedAt.toDate()
        : d.resolvedAt
          ? new Date(d.resolvedAt)
          : undefined;
      events.push({
        id: `incident-${doc.id}`,
        type: "incident",
        timestamp: ts.toISOString(),
        incidentType: d.type as string,
        description: d.description as string | undefined,
        affectedSections: d.affectedSections as string[] | undefined,
        isActive: d.isActive as boolean | undefined,
        source: d.source as string | undefined,
        resolvedAt: resolvedAt?.toISOString(),
        resolvedByIncidentId: d.resolvedByIncidentId as string | undefined,
      });
    }

    for (const doc of notifLogsSnap.docs) {
      const d = doc.data();
      const ts: Date = d.timestamp?.toDate ? d.timestamp.toDate() : new Date(d.timestamp);
      const newStatus = d.newStatus as string;
      const isThreshold = newStatus === "manyReports";
      const content = NOTIFICATION_CONTENT[newStatus];

      events.push({
        id: `notif-${doc.id}`,
        type: isThreshold ? "threshold" : "notification",
        timestamp: ts.toISOString(),
        oldStatus: d.oldStatus as string,
        newStatus,
        sentCount: d.sentCount as number,
        failureCount: d.failureCount as number | undefined,
        attempted: d.attempted as number | undefined,
        deferred: d.deferred as boolean | undefined,
        notifTitle: content?.title_fr,
        notifBody: content?.body_fr,
        reportCount: d.reportCount as number | undefined,
      });
    }

    // Sort chronologically (oldest first)
    events.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    return NextResponse.json({ events });
  } catch (error) {
    console.error("Admin timeline API error:", error);
    return NextResponse.json({ error: "Failed to fetch timeline" }, { status: 500 });
  }
}
