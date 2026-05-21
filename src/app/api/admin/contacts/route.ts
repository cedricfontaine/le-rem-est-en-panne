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
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ")
      ? authHeader.substring(7)
      : new URL(request.url).searchParams.get("token");

    const authError = checkAdminAuth(token);
    if (authError) return authError;

    const tokenHash = hashIP(token!);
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
