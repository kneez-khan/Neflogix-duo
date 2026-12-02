/**
 * Supabase environment helpers.
 * Supports modern Publishable/Secret keys (sb_publishable_ / sb_secret_)
 * as well as legacy anon/service_role keys for backward compatibility.
 */

export function getSupabaseUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!url || url.includes("your-project-ref")) return null;
  return url;
}

export function getSupabasePublishableKey(): string | null {
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!key || key.includes("your-public-anon-key") || key.includes("your-publishable-key")) {
    return null;
  }
  return key;
}

export function getSupabaseSecretKey(): string | null {
  const key =
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key || key.includes("your-service-role-key") || key.includes("your-secret-key")) {
    return null;
  }
  return key;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(getSupabaseUrl() && getSupabasePublishableKey());
}
