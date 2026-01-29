import { NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    // Simple protection: check for admin token in query params
    const { searchParams } = new URL(request.url);
    const token = searchParams.get("token");
    
    // You can set this as an environment variable for better security
    const adminToken = process.env.ADMIN_TOKEN || "rem-admin-2026";
    
    if (token !== adminToken) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const db = getDb();
    const now = new Date();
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
      };
    });

    // Group by type
    const byType = {
      panne: reports.filter((r) => r.type === "panne").length,
      retard: reports.filter((r) => r.type === "retard").length,
      autre: reports.filter((r) => r.type === "autre").length,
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
