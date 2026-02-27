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

function hashIP(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").substring(0, 16);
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

    const db = getDb();
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Get all user reports from last 24 hours
    const reportsSnap = await db
      .collection(COLLECTIONS.USER_REPORTS)
      .where("timestamp", ">=", twentyFourHoursAgo)
      .orderBy("timestamp", "desc")
      .get();

    const reports = reportsSnap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        type: data.type,
        stationId: data.stationId || null,
        timestamp: data.timestamp?.toDate().toISOString() || new Date().toISOString(),
        ipHash: data.ipHash,
        expiresAt: data.expiresAt?.toDate().toISOString() || null,
        source: data.source || "web",
        messagePreview: data.messagePreview ?? null,
        userAgent: data.userAgent ?? null,
      };
    });

    // Group by type
    const byType = {
      panne: reports.filter((r) => r.type === "panne").length,
      retard: reports.filter((r) => r.type === "retard").length,
      autre: reports.filter((r) => r.type === "autre").length,
      portes: reports.filter((r) => r.type === "portes").length,
    };

    return NextResponse.json({
      total: reports.length,
      byType,
      reports,
    });
  } catch (error) {
    console.error("Admin reports API error:", error);
    return NextResponse.json(
      { error: "Failed to fetch reports" },
      { status: 500 }
    );
  }
}
