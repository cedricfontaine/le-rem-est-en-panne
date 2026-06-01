import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";

export function checkAdminAuth(token: string | null): NextResponse | null {
  const adminToken = process.env.ADMIN_TOKEN?.trim();
  if (!adminToken) {
    console.error("[admin] ADMIN_TOKEN not configured — refusing request");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }
  if (
    !token ||
    token.length !== adminToken.length ||
    !timingSafeEqual(Buffer.from(token), Buffer.from(adminToken))
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}
