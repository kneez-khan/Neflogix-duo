import { NextRequest } from "next/server";
import { apiOk, requireAuth } from "@/lib/server/security";
import { getSupabasePublishableKey, getSupabaseSecretKey, getSupabaseUrl, isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseAdminClient, createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;

  const url = getSupabaseUrl();
  const hasPublishable = Boolean(getSupabasePublishableKey());
  const hasSecret = Boolean(getSupabaseSecretKey());
  const configured = isSupabaseConfigured();

  if (!configured || !url) {
    return apiOk({
      configured: false,
      connected: false,
      hasPublishableKey: hasPublishable,
      hasSecretKey: hasSecret,
      schemaReady: false,
      message: "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to .env.local to connect Supabase.",
    });
  }

  try {
    const admin = createSupabaseAdminClient();
    const client = admin ?? (await createSupabaseServerClient());
    if (!client) {
      return apiOk({
        configured: true,
        connected: false,
        hasPublishableKey: hasPublishable,
        hasSecretKey: hasSecret,
        schemaReady: false,
        message: "Could not initialize Supabase client.",
      });
    }

    const { error } = await client.from("businesses").select("id", { head: true, count: "exact" });
    if (error) {
      const missingTable = /relation .* does not exist|schema cache/i.test(error.message);
      return apiOk({
        configured: true,
        connected: true,
        hasPublishableKey: hasPublishable,
        hasSecretKey: hasSecret,
        schemaReady: false,
        projectHost: new URL(url).host,
        message: missingTable
          ? "Connected to Supabase! Run supabase/migrations/001_initial_schema.sql in Supabase SQL Editor to create tables."
          : `Connected to Supabase (${error.message})`,
      });
    }

    return apiOk({
      configured: true,
      connected: true,
      hasPublishableKey: hasPublishable,
      hasSecretKey: hasSecret,
      schemaReady: true,
      projectHost: new URL(url).host,
      message: "Supabase Auth & Postgres schema connected and ready.",
    });
  } catch (e) {
    return apiOk({
      configured: true,
      connected: false,
      hasPublishableKey: hasPublishable,
      hasSecretKey: hasSecret,
      schemaReady: false,
      message: e instanceof Error ? e.message : "Failed to reach Supabase.",
    });
  }
}
