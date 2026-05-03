import createMiddleware from "next-intl/middleware";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { routing } from "./src/i18n/routing";

const intlMiddleware = createMiddleware(routing);

export default function middleware(request: NextRequest) {
  // Cloud Run forwards external 443 to the container's 8080 internally, and
  // Next picks that port up on request.nextUrl. Strip it so any redirect
  // built downstream (locale prefix, apex→www) doesn't leak ":8080" to the
  // browser, which would 100% time out since only 443 is exposed.
  request.nextUrl.port = "";

  const url = request.nextUrl;
  if (url.hostname === "le-rem-est-en-panne.ca") {
    const wwwUrl = new URL(request.url);
    wwwUrl.hostname = "www.le-rem-est-en-panne.ca";
    wwwUrl.protocol = "https:";
    wwwUrl.port = "";
    return NextResponse.redirect(wwwUrl, 301);
  }

  const response = intlMiddleware(request);
  const location = response.headers.get("location");
  if (location) {
    try {
      const fixed = new URL(location);
      if (fixed.port) {
        fixed.port = "";
        response.headers.set("location", fixed.toString());
      }
    } catch {
      // Relative Location — no port to strip.
    }
  }
  return response;
}

export const config = {
  matcher: [
    // Match all pathnames except for
    // - API routes (/api/...)
    // - Next.js internals (/_next/...)
    // - Static files with extensions (.js, .css, .png, etc.)
    "/((?!api|_next|.*\\.[\\w]+$).*)",
  ],
};
