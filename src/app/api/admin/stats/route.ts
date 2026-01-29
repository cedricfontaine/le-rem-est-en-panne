import { NextResponse } from "next/server";
import { getLoggingClient } from "@/lib/logging-client";
import { createHash } from "crypto";

export const dynamic = "force-dynamic";

// Simple in-memory rate limiting for admin endpoints
const adminRateLimitMap = new Map<string, number[]>();
const ADMIN_RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const MAX_ADMIN_REQUESTS_PER_WINDOW = 20;

function isAdminRateLimited(identifier: string): boolean {
  const now = Date.now();
  const requests = adminRateLimitMap.get(identifier) || [];

  // Filter out old requests
  const recentRequests = requests.filter(
    (time) => now - time < ADMIN_RATE_LIMIT_WINDOW
  );

  if (recentRequests.length >= MAX_ADMIN_REQUESTS_PER_WINDOW) {
    return true;
  }

  // Add current request
  recentRequests.push(now);
  adminRateLimitMap.set(identifier, recentRequests);

  return false;
}

// Hash IP address for privacy (never expose raw IPs)
function hashIP(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").substring(0, 16);
}

// Extract and hash IP address from Cloud Run log entry
function extractAndHashIPFromLogEntry(entry: any): string | null {
  try {
    let ip: string | null = null;
    
    // Cloud Run logs structure: entry.metadata.httpRequest (confirmed by test script)
    // Try metadata first (most common in Cloud Run)
    if (entry.metadata?.httpRequest?.remoteIp) {
      ip = entry.metadata.httpRequest.remoteIp;
    } else if (entry.data?.httpRequest?.remoteIp) {
      ip = entry.data.httpRequest.remoteIp;
    } else if (entry.httpRequest?.remoteIp) {
      // Fallback: direct property
      ip = entry.httpRequest.remoteIp;
    } else if (entry.jsonPayload?.remoteIp) {
      ip = entry.jsonPayload.remoteIp;
    } else {
      // Try to extract from log message (less reliable)
      const message = entry.textPayload || entry.jsonPayload?.message || "";
      const ipMatch = message.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
      if (ipMatch) {
        ip = ipMatch[0];
      }
    }

    // Hash the IP immediately for privacy
    return ip ? hashIP(ip) : null;
  } catch (error) {
    console.warn("Error extracting IP from log entry:", error);
    return null;
  }
}

export async function GET(request: Request) {
  try {
    // Get token from Authorization header (more secure than query param)
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.substring(7)
      : new URL(request.url).searchParams.get("token"); // Fallback to query param for compatibility
    
    const adminToken = process.env.ADMIN_TOKEN || "rem-admin-2026";
    
    if (!token || token !== adminToken) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Rate limiting: use token hash as identifier
    const tokenHash = hashIP(token);
    if (isAdminRateLimited(tokenHash)) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429 }
      );
    }

    const logging = getLoggingClient();
    
    // Extract project ID from service account (same as Firebase Admin uses)
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!serviceAccount) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT not set");
    }
    const parsedServiceAccount = JSON.parse(serviceAccount);
    const projectId = parsedServiceAccount.project_id;
    
    const serviceName = process.env.CLOUD_RUN_SERVICE || "rem-app";
    const region = process.env.CLOUD_RUN_REGION || "us-central1";

    if (!projectId) {
      throw new Error("Could not extract project_id from service account");
    }

    const now = new Date();
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Format timestamps for Logging API (RFC3339)
    const formatTimestamp = (date: Date) => {
      return date.toISOString();
    };

    // Query logs for last hour
    // Exclude admin endpoints and API routes for privacy
    const oneHourAgoStr = formatTimestamp(oneHourAgo);
    const filterLastHour = `
      resource.type="cloud_run_revision"
      AND resource.labels.service_name="${serviceName}"
      AND resource.labels.location="${region}"
      AND httpRequest.requestMethod="GET"
      AND timestamp>="${oneHourAgoStr}"
      AND httpRequest.status>=200
      AND httpRequest.status<400
    `.replace(/\s+/g, " ").trim();

    console.log("Querying logs with filter:", filterLastHour);
    console.log("Service name:", serviceName, "Region:", region);

    const [entriesLastHour] = await logging.getEntries({
      filter: filterLastHour,
      pageSize: 5000, // Reduced to limit costs and improve performance
      orderBy: "timestamp desc",
    });

    console.log(`Found ${entriesLastHour.length} log entries for last hour`);

    // Extract unique hashed IPs and count requests for last hour
    const hashedIPsLastHour = new Set<string>();
    let totalRequestsLastHour = 0;
    let entriesWithIP = 0;
    let entriesExcluded = 0;

    for (const entry of entriesLastHour) {
      // Exclude admin and sensitive API endpoints (but include public APIs like /api/status)
      // Check metadata structure (Cloud Run logs use metadata.httpRequest)
      const requestUrl = entry.metadata?.httpRequest?.requestUrl || 
                        entry.data?.httpRequest?.requestUrl || 
                        entry.httpRequest?.requestUrl || 
                        "";
      
      // Exclude only admin endpoints and sensitive APIs, not all /api/* endpoints
      if (requestUrl.includes("/admin/") || 
          requestUrl.includes("/api/admin/") || 
          requestUrl.includes("/api/webhook") ||
          requestUrl.includes("/api/track")) {
        entriesExcluded++;
        continue;
      }

      const hashedIP = extractAndHashIPFromLogEntry(entry);
      if (hashedIP) {
        hashedIPsLastHour.add(hashedIP);
        totalRequestsLastHour++;
        entriesWithIP++;
      }
    }

    console.log(`Last hour: ${totalRequestsLastHour} requests, ${hashedIPsLastHour.size} unique visitors, ${entriesExcluded} excluded`);

    // Query logs for last 24 hours
    // Exclude admin endpoints and API routes for privacy
    const twentyFourHoursAgoStr = formatTimestamp(twentyFourHoursAgo);
    const filterLast24h = `
      resource.type="cloud_run_revision"
      AND resource.labels.service_name="${serviceName}"
      AND resource.labels.location="${region}"
      AND httpRequest.requestMethod="GET"
      AND timestamp>="${twentyFourHoursAgoStr}"
      AND httpRequest.status>=200
      AND httpRequest.status<400
    `.replace(/\s+/g, " ").trim();

    console.log("Querying logs for last 24h with filter:", filterLast24h);

    const [entriesLast24h] = await logging.getEntries({
      filter: filterLast24h,
      pageSize: 5000, // Reduced to limit costs and improve performance
      orderBy: "timestamp desc",
    });

    console.log(`Found ${entriesLast24h.length} log entries for last 24h`);

    // Extract unique hashed IPs and count requests for last 24h
    const hashedIPsLast24h = new Set<string>();
    let totalRequestsLast24h = 0;
    let entriesWithIP24h = 0;
    let entriesExcluded24h = 0;

    for (const entry of entriesLast24h) {
      // Exclude admin and sensitive API endpoints (but include public APIs like /api/status)
      // Check metadata structure (Cloud Run logs use metadata.httpRequest)
      const requestUrl = entry.metadata?.httpRequest?.requestUrl || 
                        entry.data?.httpRequest?.requestUrl || 
                        entry.httpRequest?.requestUrl || 
                        "";
      
      // Exclude only admin endpoints and sensitive APIs, not all /api/* endpoints
      if (requestUrl.includes("/admin/") || 
          requestUrl.includes("/api/admin/") || 
          requestUrl.includes("/api/webhook") ||
          requestUrl.includes("/api/track")) {
        entriesExcluded24h++;
        continue;
      }

      const hashedIP = extractAndHashIPFromLogEntry(entry);
      if (hashedIP) {
        hashedIPsLast24h.add(hashedIP);
        totalRequestsLast24h++;
        entriesWithIP24h++;
      }
    }

    console.log(`Last 24h: ${totalRequestsLast24h} requests, ${hashedIPsLast24h.size} unique visitors, ${entriesExcluded24h} excluded`);

    return NextResponse.json({
      lastHour: {
        uniqueVisitors: hashedIPsLastHour.size,
        totalVisits: totalRequestsLastHour,
      },
      last24h: {
        uniqueVisitors: hashedIPsLast24h.size,
        totalVisits: totalRequestsLast24h,
      },
      // Debug info (remove in production)
      _debug: {
        entriesFoundLastHour: entriesLastHour.length,
        entriesFoundLast24h: entriesLast24h.length,
        entriesWithIPLastHour: entriesWithIP,
        entriesExcludedLastHour: entriesExcluded,
        entriesWithIPLast24h: entriesWithIP24h,
        entriesExcludedLast24h: entriesExcluded24h,
      },
    });
  } catch (error) {
    console.error("Admin stats API error:", error);
    return NextResponse.json(
      { 
        error: "Failed to fetch stats",
        details: error instanceof Error ? error.message : "Unknown error"
      },
      { status: 500 }
    );
  }
}
