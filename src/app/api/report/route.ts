import { NextRequest, NextResponse } from "next/server";
import { createHash } from "crypto";
import { getDb, COLLECTIONS, STATUS_DOC_ID } from "@/lib/firebase-admin";
import { maybeSendNotifications } from "@/lib/push-notifications";
import { FieldValue } from "firebase-admin/firestore";
import { isAllowedOriginOrReferer } from "@/lib/allowed-origin";
import type { ReportRequest, ReportResponse, ReportType } from "@/lib/types";

// Number of user reports in the last hour that triggers a "manyReports" push notification
const USER_REPORTS_MANY_THRESHOLD = 15;

// Simple in-memory rate limiting (per instance)
const rateLimitMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const MAX_REQUESTS_PER_WINDOW = 10;

function isRateLimited(ipHash: string): boolean {
  const now = Date.now();
  const requests = rateLimitMap.get(ipHash) || [];

  // Filter out old requests
  const recentRequests = requests.filter(
    (time) => now - time < RATE_LIMIT_WINDOW
  );

  if (recentRequests.length >= MAX_REQUESTS_PER_WINDOW) {
    return true;
  }

  // Add current request
  recentRequests.push(now);
  rateLimitMap.set(ipHash, recentRequests);

  return false;
}

function hashIP(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").substring(0, 16);
}

function getClientIP(request: NextRequest): string {
  // Check various headers for the real IP
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    return forwardedFor.split(",")[0].trim();
  }

  const realIP = request.headers.get("x-real-ip");
  if (realIP) {
    return realIP;
  }

  // Fallback
  return "unknown";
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
    const userAgentStored =
      userAgent && userAgent.length > 0 ? userAgent.slice(0, 512) : null;

    const noteSanitized = body.note?.trim().slice(0, 500) || null;

    await db.collection(COLLECTIONS.USER_REPORTS).add({
      stationId: body.stationId || null,
      type: body.type,
      timestamp: now,
      ipHash,
      expiresAt,
      source: "web",
      ...(noteSanitized && { note: noteSanitized }),
      ...(userAgentStored && { userAgent: userAgentStored }),
      ...(deviceId && { deviceId }),
    });

    // Update the user reports count in status
    const reportsCount = await db
      .collection(COLLECTIONS.USER_REPORTS)
      .where("timestamp", ">=", oneHourAgo)
      .count()
      .get();

    await db
      .collection(COLLECTIONS.STATUS)
      .doc(STATUS_DOC_ID)
      .set(
        {
          activeUserReports: reportsCount.data().count,
          lastUpdate: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

    // Send manyReports notification if we just crossed the threshold from ok
    const newCount = reportsCount.data().count;
    if (
      prevGlobalStatus === "ok" &&
      newCount >= USER_REPORTS_MANY_THRESHOLD &&
      newCount - 1 < USER_REPORTS_MANY_THRESHOLD
    ) {
      await maybeSendNotifications("ok", "manyReports", []);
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
