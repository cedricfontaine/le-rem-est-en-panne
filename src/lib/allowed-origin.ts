import type { NextRequest } from "next/server";

/**
 * Allowed base URL for Origin/Referer check (e.g. https://le-rem-est-en-panne.ca).
 * Set NEXT_PUBLIC_BASE_URL in env. If not set, the check is skipped (e.g. local dev).
 */
function getAllowedBaseUrl(): string | null {
  const base = process.env.NEXT_PUBLIC_BASE_URL?.trim();
  if (!base) return null;
  return base.replace(/\/$/, "");
}

/**
 * Returns true if the request is allowed based on Origin or Referer.
 * - If NEXT_PUBLIC_BASE_URL is not set, allows the request (no check).
 * - Otherwise requires Origin to equal the base URL, or Referer to start with the base URL.
 */
export function isAllowedOriginOrReferer(request: NextRequest): boolean {
  const allowedBase = getAllowedBaseUrl();
  if (!allowedBase) return true;

  const origin = request.headers.get("origin")?.trim() ?? null;
  const referer = request.headers.get("referer")?.trim() ?? null;

  if (origin && origin === allowedBase) return true;
  if (referer && (referer === allowedBase || referer.startsWith(allowedBase + "/")))
    return true;

  return false;
}
