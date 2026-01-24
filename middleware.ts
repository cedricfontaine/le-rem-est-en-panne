import createMiddleware from "next-intl/middleware";
import { routing } from "./src/i18n/routing";

export default createMiddleware(routing);

export const config = {
  matcher: [
    // Match all pathnames except for
    // - API routes (/api/...)
    // - Next.js internals (/_next/...)
    // - Static files with extensions (.js, .css, .png, etc.)
    "/((?!api|_next|.*\\.[\\w]+$).*)",
  ],
};
