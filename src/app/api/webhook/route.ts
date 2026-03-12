import { NextRequest, NextResponse } from "next/server";
import { validateRequest } from "twilio";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { parseSMS } from "@/lib/sms-parser";
import { normalizeMessageForDedup } from "@/lib/format";
import { maybeSendNotifications } from "@/lib/push-notifications";
import { FieldValue } from "firebase-admin/firestore";
import type { GlobalStatus } from "@/lib/types";

// GET method for testing/verification (Twilio webhooks use POST)
export async function GET() {
  return NextResponse.json(
    {
      message: "Webhook endpoint is active. Twilio should use POST method.",
      endpoint: "/api/webhook",
      method: "POST",
    },
    { status: 200 }
  );
}

export async function POST(request: NextRequest) {
  try {
    // Get the raw body for signature validation
    const formData = await request.formData();
    const body = Object.fromEntries(formData.entries());

    // Validate Twilio signature
    const twilioSignature = request.headers.get("x-twilio-signature");
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const webhookUrl =
      process.env.NEXT_PUBLIC_BASE_URL + "/api/webhook" ||
      request.url;

    if (!authToken) {
      console.error("TWILIO_AUTH_TOKEN not configured");
      return NextResponse.json(
        { error: "Server configuration error" },
        { status: 500 }
      );
    }

    if (!twilioSignature) {
      console.error("Missing Twilio signature");
      return NextResponse.json(
        { error: "Missing signature" },
        { status: 401 }
      );
    }

    // Convert body to params object for validation
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(body)) {
      params[key] = String(value);
    }

    const isValid = validateRequest(
      authToken,
      twilioSignature,
      webhookUrl,
      params
    );

    if (!isValid) {
      console.error("Invalid Twilio signature");
      return NextResponse.json(
        { error: "Invalid signature" },
        { status: 401 }
      );
    }

    // Extract SMS content
    const smsBody = params.Body;
    const from = params.From;

    if (!smsBody) {
      return NextResponse.json(
        { error: "No message body" },
        { status: 400 }
      );
    }

    console.warn(`Received SMS from ${from}: ${smsBody}`);
    console.warn(`SMS body length: ${smsBody.length}, first 100 chars: ${smsBody.substring(0, 100)}`);

    // Parse the SMS
    const parsed = parseSMS(smsBody);

    console.warn(`Parsed SMS type: ${parsed.type}, affected stations: ${parsed.affectedStations.length}, affected sections: ${parsed.affectedSections.length}`);

    // Ignore subscription/administrative messages
    if (parsed.type === "ignore") {
      console.warn("Ignoring administrative message");
      return new NextResponse(
        '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
        {
          status: 200,
          headers: { "Content-Type": "application/xml" },
        }
      );
    }
    
    const db = getDb();
    const now = new Date();

    // Capture status before any change so we can detect transitions
    const prevStatusDoc = await db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get();
    const prevStatus: GlobalStatus = prevStatusDoc.data()?.globalStatus ?? "ok";

    if (parsed.type === "reprise") {
      const activeIncidents = await db
        .collection(COLLECTIONS.INCIDENTS)
        .where("isActive", "==", true)
        .get();

      const batch = db.batch();

      const reprisesections = new Set(parsed.affectedSections);
      const hasScope = reprisesections.size > 0;

      activeIncidents.docs.forEach((doc) => {
        const incidentSections: string[] = doc.data().affectedSections ?? [];

        // If the reprise targets specific sections, only resolve incidents
        // whose sections overlap. A reprise with no sections (whole-network)
        // resolves everything.
        const overlaps =
          !hasScope ||
          incidentSections.some((s) => reprisesections.has(s));

        if (overlaps) {
          batch.update(doc.ref, {
            isActive: false,
            resolvedAt: now,
          });
        }
      });

      // Record reprise as inactive (reprise graduelle = service resuming, not an ongoing perturbation)
      const incidentRef = db.collection(COLLECTIONS.INCIDENTS).doc();
      batch.set(incidentRef, {
        rawMessage: smsBody,
        type: "reprise",
        affectedSections: parsed.affectedSections,
        affectedStations: parsed.affectedStations,
        description: parsed.description,
        timestamp: now,
        resolvedAt: now,
        isActive: false,
        source: "twilio",
      });

      await batch.commit();

      // Update global status then notify
      const newStatus = await updateGlobalStatus(db);
      await maybeSendNotifications(prevStatus, newStatus, parsed.affectedSections);
    } else {
      // When REM sends a perturbation after a panne, it means the panne is over
      if (parsed.type === "perturbation") {
        const activeIncidentsSnap = await db
          .collection(COLLECTIONS.INCIDENTS)
          .where("isActive", "==", true)
          .get();
        const activePannes = activeIncidentsSnap.docs.filter(
          (doc) => doc.data().type === "panne"
        );
        if (activePannes.length > 0) {
          const resolveBatch = db.batch();
          activePannes.forEach((doc) => {
            resolveBatch.update(doc.ref, {
              isActive: false,
              resolvedAt: now,
            });
          });
          await resolveBatch.commit();
          console.warn(`Resolved ${activePannes.length} active panne(s) because new perturbation received`);
        }
      }

      // Check for duplicates before creating new incident
      // Look for similar messages in the last 30 minutes
      const thirtyMinutesAgo = new Date(now.getTime() - 30 * 60 * 1000);
      const normalizedMessage = normalizeMessageForDedup(smsBody);
      
      const recentIncidents = await db
        .collection(COLLECTIONS.INCIDENTS)
        .where("timestamp", ">=", thirtyMinutesAgo)
        .where("source", "==", "twilio")
        .get();

      const isDuplicate = recentIncidents.docs.some((doc) => {
        const existingMessage = doc.data().rawMessage || "";
        const normalizedExisting = normalizeMessageForDedup(existingMessage);
        // Consider duplicate if normalized messages are very similar (same or almost same)
        return normalizedExisting === normalizedMessage ||
               (normalizedMessage.length > 20 && 
                normalizedExisting.includes(normalizedMessage.substring(0, 50)) &&
                normalizedMessage.includes(normalizedExisting.substring(0, 50)));
      });

      if (isDuplicate) {
        console.warn("Duplicate message detected, skipping incident creation");
        // Still update status in case other incidents changed
        await updateGlobalStatus(db);
      } else {
        // Create new incident
        const incidentRef = db.collection(COLLECTIONS.INCIDENTS).doc();
        await incidentRef.set({
          rawMessage: smsBody,
          type: parsed.type,
          affectedSections: parsed.affectedSections,
          affectedStations: parsed.affectedStations,
          description: parsed.description,
          timestamp: now,
          resolvedAt: null,
          isActive: true,
          source: "twilio",
        });

        // Update global status then notify
        const newStatus = await updateGlobalStatus(db);
        await maybeSendNotifications(prevStatus, newStatus, parsed.affectedSections);
      }
    }

    // Return TwiML response (empty, no reply needed)
    return new NextResponse(
      '<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
      {
        status: 200,
        headers: {
          "Content-Type": "application/xml",
        },
      }
    );
  } catch (error) {
    console.error("Webhook error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

async function updateGlobalStatus(
  db: FirebaseFirestore.Firestore
): Promise<GlobalStatus> {
  // Get active incidents
  const activeIncidents = await db
    .collection(COLLECTIONS.INCIDENTS)
    .where("isActive", "==", true)
    .get();

  // Get active maintenances
  const now = new Date();
  const activeMaintenances = await db
    .collection(COLLECTIONS.MAINTENANCES)
    .where("startDate", "<=", now)
    .where("endDate", ">=", now)
    .get();

  // Get active user reports (last hour)
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const activeReports = await db
    .collection(COLLECTIONS.USER_REPORTS)
    .where("timestamp", ">=", oneHourAgo)
    .get();

  // Determine global status
  let globalStatus: GlobalStatus = "ok";
  const affectedSections: string[] = [];

  // Collect affected sections from incidents
  activeIncidents.docs.forEach((doc) => {
    const data = doc.data();
    if (data.type === "panne") {
      globalStatus = "panne";
    } else if (data.type === "perturbation" && globalStatus !== "panne") {
      globalStatus = "perturbation";
    }
    if (data.affectedSections) {
      affectedSections.push(...data.affectedSections);
    }
  });

  // Check maintenances if no incidents
  if (globalStatus === "ok" && !activeMaintenances.empty) {
    globalStatus = "maintenance";
    activeMaintenances.docs.forEach((doc) => {
      const data = doc.data();
      if (data.affectedSections) {
        affectedSections.push(...data.affectedSections);
      }
    });
  }

  // Update status document
  const statusRef = db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID);
  await statusRef.set(
    {
      globalStatus,
      hasActiveIncident: !activeIncidents.empty,
      hasActiveMaintenance: !activeMaintenances.empty,
      activeIncidentsCount: activeIncidents.size,
      activeMaintenancesCount: activeMaintenances.size,
      activeUserReports: activeReports.size,
      affectedSections: [...new Set(affectedSections)],
      lastUpdate: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return globalStatus;
}
