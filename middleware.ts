import createMiddleware from "next-intl/middleware";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { routing } from "./src/i18n/routing";

const intlMiddleware = createMiddleware(routing);

export default function middleware(request: NextRequest) {
  const url = request.nextUrl;
  if (url.hostname === "le-rem-est-en-panne.ca") {
    const wwwUrl = new URL(request.url);
    wwwUrl.hostname = "www.le-rem-est-en-panne.ca";
    wwwUrl.protocol = "https:";
    return NextResponse.redirect(wwwUrl, 301);
  }
  return intlMiddleware(request);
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
