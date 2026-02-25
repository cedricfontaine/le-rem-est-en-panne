import type { NextRequest } from "next/server";

/**
 * Allowed base URL for Origin/Referer check (e.g. https://www.le-rem-est-en-panne.ca).
 * Set NEXT_PUBLIC_BASE_URL in env. If not set, the check is skipped (e.g. local dev).
 */
function getAllowedBaseUrl(): string | null {
  const base = process.env.NEXT_PUBLIC_BASE_URL?.trim();
  if (!base) return null;
  return base.replace(/\/$/, "");
}

/** Returns the alternate host variant (www ↔ non-www) for the same scheme and path. */
function getAlternateBaseUrl(base: string): string {
  try {
    const u = new URL(base);
    if (u.hostname.startsWith("www.")) {
      u.hostname = u.hostname.slice(4);
    } else {
      u.hostname = "www." + u.hostname;
    }
    return u.origin;
  } catch {
    return base;
  }
}

/**
 * Returns true if the request is allowed based on Origin or Referer.
 * - If NEXT_PUBLIC_BASE_URL is not set, allows the request (no check).
 * - Otherwise requires Origin/Referer to match the base URL or its www/non-www variant.
 */
export function isAllowedOriginOrReferer(request: NextRequest): boolean {
  const allowedBase = getAllowedBaseUrl();
  if (!allowedBase) return true;

  const alternateBase = getAlternateBaseUrl(allowedBase);
  const allowedBases = [allowedBase, alternateBase];

  const origin = request.headers.get("origin")?.trim() ?? null;
  const referer = request.headers.get("referer")?.trim() ?? null;

  if (origin && allowedBases.includes(origin)) return true;
  if (
    referer &&
    allowedBases.some(
      (b) => referer === b || referer.startsWith(b + "/")
    )
  )
    return true;

  return false;
}
