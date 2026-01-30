import { NextResponse } from "next/server";
import { getDb, COLLECTIONS } from "@/lib/firebase-admin";
import { createHash } from "crypto";

export const dynamic = "force-dynamic";

const adminRateLimitMap = new Map<string, number[]>();
const ADMIN_RATE_LIMIT_WINDOW = 60 * 1000;
const MAX_ADMIN_REQUESTS_PER_WINDOW = 20;

function isAdminRateLimited(identifier: string): boolean {
  const now = Date.now();
  const requests = adminRateLimitMap.get(identifier) || [];
  const recentRequests = requests.filter(
    (time) => now - time < ADMIN_RATE_LIMIT_WINDOW
  );
  if (recentRequests.length >= MAX_ADMIN_REQUESTS_PER_WINDOW) return true;
  recentRequests.push(now);
  adminRateLimitMap.set(identifier, recentRequests);
  return false;
}

function hashIP(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").substring(0, 16);
}

export async function GET(request: Request) {
  try {
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.substring(7)
      : new URL(request.url).searchParams.get("token");

    const adminToken = process.env.ADMIN_TOKEN || "rem-admin-2026";
    if (!token || token !== adminToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const tokenHash = hashIP(token);
    if (isAdminRateLimited(tokenHash)) {
      return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const db = getDb();
    const snapshot = await db.collection(COLLECTIONS.CONTACT_MESSAGES).get();

    return NextResponse.json({ count: snapshot.size });
  } catch (error) {
    console.error("Admin contacts API error:", error);
    return NextResponse.json(
      { error: "Failed to fetch contact count" },
      { status: 500 }
    );
  }
}
