import { NextResponse, type NextRequest } from "next/server";

/**
 * Edge route guard (first layer). Redirects page requests without a session-presence cookie
 * to /login before any app HTML is rendered. Role checks happen in the client guard
 * (components/RouteGuard) and — authoritatively — on the API (ARCHITECTURE.md §7).
 * NOTE: the presence cookie is not a credential; it carries no token.
 */
const PROTECTED = ["/dashboard", "/orders", "/couriers", "/settlements", "/reconciliation", "/returns", "/expenses", "/profit", "/discrepancies", "/reports", "/team", "/audit", "/settings", "/unauthorized"];

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isProtected = PROTECTED.some(p => pathname === p || pathname.startsWith(p + "/"));
  const hasSession = req.cookies.get("mlg_auth")?.value === "1";
  if (isProtected && !hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = "/login"; url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  if (pathname === "/login" && hasSession) {
    const url = req.nextUrl.clone(); url.pathname = "/dashboard"; url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/((?!_next|api|architecture|assets|favicon).*)"] };
