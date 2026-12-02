import { NextResponse, type NextRequest } from "next/server";
import { refreshSupabaseSession } from "@/lib/supabase/middleware";

const PROTECTED = ["/dashboard", "/orders", "/couriers", "/settlements", "/reconciliation", "/returns", "/expenses", "/profit", "/discrepancies", "/reports", "/team", "/audit", "/settings", "/unauthorized", "/scanproof", "/integrations", "/platform"];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isProtected = PROTECTED.some(p => pathname === p || pathname.startsWith(p + "/"));

  const { response, hasSupabaseUser } = await refreshSupabaseSession(req);
  const hasSession = hasSupabaseUser || req.cookies.get("mlg_auth")?.value === "1";

  if (isProtected && !hasSession) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  if (pathname === "/login" && hasSession && !req.nextUrl.searchParams.has("next") && !req.nextUrl.searchParams.has("reason")) {
    const url = req.nextUrl.clone();
    url.pathname = "/dashboard";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = { matcher: ["/((?!_next|api|architecture|assets|favicon).*)"] };
