import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabasePublishableKey, getSupabaseUrl } from "./config";

/**
 * Refreshes Supabase Auth session cookies via getClaims() when Supabase is configured.
 */
export async function refreshSupabaseSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();
  if (!url || !key) return { response, hasSupabaseUser: false };

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  // Do not run logic between createServerClient and getClaims()
  const { data } = await supabase.auth.getClaims();
  return { response, hasSupabaseUser: Boolean(data?.claims?.sub) };
}
