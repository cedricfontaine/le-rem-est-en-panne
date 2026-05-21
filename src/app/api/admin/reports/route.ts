import { NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { createHash } from "crypto";
import { checkAdminAuth } from "@/lib/admin-auth";
import { createRateLimiter } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const isAdminRateLimited = createRateLimiter(60 * 1000, 20);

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
    
    const authError = checkAdminAuth(token);
    if (authError) return authError;

    // Rate limiting: use token hash as identifier
    const tokenHash = hashIP(token!);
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
