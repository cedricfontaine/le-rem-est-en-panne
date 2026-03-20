import { NextRequest, NextResponse } from "next/server";
import { sendDeferredNotifications } from "@/lib/push-notifications";

export const dynamic = "force-dynamic";

function getCronToken(request: NextRequest): string | null {
  const header = request.headers.get("x-deferred-notif-cron-token");
  if (header) return header;
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return new URL(request.url).searchParams.get("token");
}

export async function GET(request: NextRequest) {
  try {
    const token = getCronToken(request);
    const expectedToken = process.env.DEFERRED_NOTIF_CRON_TOKEN;

    if (!expectedToken) {
      console.error("[deferred-notifications] DEFERRED_NOTIF_CRON_TOKEN not set");
      return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
    }

    if (!token || token !== expectedToken) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { sent, skipped } = await sendDeferredNotifications();

    return NextResponse.json({
      sent,
      skipped,
      message: `Sent ${sent} deferred notification(s), skipped ${skipped}`,
    });
  } catch (error) {
    console.error("[deferred-notifications] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
