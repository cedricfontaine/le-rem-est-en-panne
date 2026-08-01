import { headers } from "next/headers";
import type { MonthlyStatsResponse } from "./types";

export async function fetchMonthlyStats(): Promise<MonthlyStatsResponse | null> {
  try {
    const headersList = await headers();
    const host = headersList.get("host") || "localhost:3000";
    const protocol = host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https";

    const res = await fetch(`${protocol}://${host}/api/stats/monthly`, {
      next: { revalidate: 300 },
    });

    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}
