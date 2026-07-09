import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { createRateLimiter } from "@/lib/rate-limit";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { getClientIP } from "@/lib/request";
import { maybeSendNotifications } from "@/lib/push-notifications";
import { FieldValue } from "firebase-admin/firestore";
import { isAllowedOriginOrReferer } from "@/lib/allowed-origin";
import type { ReportRequest, ReportResponse, ReportType } from "@/lib/types";
import { USER_REPORTS_MANY_THRESHOLD } from "@/lib/constants";
import { incrementReportsByHour } from "@/lib/reports-by-hour";
import { getStationById } from "@/lib/stations";

const isRateLimited = createRateLimiter(60 * 1000, 10);

function hashIP(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").substring(0, 16);
}

const VALID_REPORT_TYPES: ReportType[] = ["panne", "retard", "autre", "portes"];

export async function POST(request: NextRequest) {
  try {
    // Get client IP and hash it
    const clientIP = getClientIP(request);
    const ipHash = hashIP(clientIP);

    // Check rate limit
    if (isRateLimited(ipHash)) {
      return NextResponse.json(
        {
          success: false,
          message: "Too many requests. Please try again later.",
        } as ReportResponse,
        { status: 429 }
      );
    }

    // Require request from allowed origin (same site)
    if (!isAllowedOriginOrReferer(request)) {
      return NextResponse.json(
        { success: false, message: "Forbidden" } as ReportResponse,
        { status: 403 }
      );
    }

    // Parse request body
    let body: ReportRequest;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid request body",
        } as ReportResponse,
        { status: 400 }
      );
    }

    // Validate report type
    if (!body.type || !VALID_REPORT_TYPES.includes(body.type)) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid report type",
        } as ReportResponse,
        { status: 400 }
      );
    }

    const db = getDb();
    const now = new Date();
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);

    // Read current global status before adding report (to detect manyReports transition)
    const prevStatusDoc = await db.collection(COLLECTIONS.STATUS).doc(STATUS_DOC_ID).get();
    const prevGlobalStatus: string = prevStatusDoc.data()?.globalStatus ?? "ok";

    // Extract device ID from Android app UA (e.g. "... REM-Status-Android/1.0 DeviceId/abc123def456789")
    const userAgent = request.headers.get("user-agent")?.trim();
    const deviceIdMatch = userAgent?.match(/DeviceId\/([a-f0-9]{16})/);
    const deviceId = deviceIdMatch ? deviceIdMatch[1] : null;

    // Check if this IP already reported in the last hour
    const existingIpReport = await db
      .collection(COLLECTIONS.USER_REPORTS)
      .where("ipHash", "==", ipHash)
      .where("timestamp", ">=", oneHourAgo)
      .limit(1)
      .get();

    if (!existingIpReport.empty) {
      return NextResponse.json(
        {
          success: false,
          message: "You have already reported a problem recently",
        } as ReportResponse,
        { status: 429 }
      );
    }

    // Check if this device already reported in the last hour
    if (deviceId) {
      const existingDeviceReport = await db
        .collection(COLLECTIONS.USER_REPORTS)
        .where("deviceId", "==", deviceId)
        .where("timestamp", ">=", oneHourAgo)
        .limit(1)
        .get();

      if (!existingDeviceReport.empty) {
        return NextResponse.json(
          {
            success: false,
            message: "You have already reported a problem recently",
          } as ReportResponse,
          { status: 429 }
        );
      }
    }

    // Create the report (store user-agent for web reports to help spot bots/abuse)
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour from now
    // Only store printable ASCII — rejects HTML tags, control chars, and log-injection payloads.
    const UA_SAFE_PATTERN = /^[\x20-\x7E]{1,512}$/;
    const userAgentStored =
      userAgent && UA_SAFE_PATTERN.test(userAgent) ? userAgent : null;

    const noteSanitized = body.note?.trim().slice(0, 500) || null;

    const stationId = body.stationId && getStationById(body.stationId) ? body.stationId : null;

    await db.collection(COLLECTIONS.USER_REPORTS).add({
      stationId,
      type: body.type,
      timestamp: now,
      ipHash,
      expiresAt,
      source: "web",
      ...(noteSanitized && { note: noteSanitized }),
      ...(userAgentStored && { userAgent: userAgentStored }),
      ...(deviceId && { deviceId }),
    });
    await incrementReportsByHour(db, now);

    // Count reports and atomically detect threshold crossing via transaction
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

    return NextResponse.json({
      success: true,
      message: "Thank you for your report!",
    } as ReportResponse);
  } catch (error) {
    console.error("Report API error:", error);
    return NextResponse.json(
      {
        success: false,
        message: "Failed to submit report",
      } as ReportResponse,
      { status: 500 }
    );
  }
}
